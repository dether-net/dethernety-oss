import { Injectable, OnModuleInit, Inject, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs/promises';
import * as fsSync from 'fs';
import * as path from 'path';
import {
  AttributeContributions,
  DTModule,
  DTMetadata,
  ModuleResolverContext,
  ResolverMap,
  deriveClassId,
  ClassKind,
} from '@dethernety/dt-module';
import { parse, Kind, type DocumentNode, type DirectiveDefinitionNode, type ObjectTypeDefinitionNode } from 'graphql';
import { safeErrorMessage } from '../../common/utils/safe-error-message';
import { DatabaseService } from '../../database/database.service';
import { ModuleManagementService } from './module-management.service';
import {
  LinkItemField,
  linkItemFieldContributions,
  LinkFieldContribution,
  linkFieldContributions,
  snapshotAnswer,
  validateContributions,
} from './attribute-contributions';
import {
  RiskEvidenceAnswer,
  collectRiskEvidenceAnswer,
  validateRiskEvidenceDeclarations,
} from './risk-evidence-declarations';
import { TemplateCacheService } from '../services/template-cache.service';
import { GqlConfig } from '../gql.config';
import { extractDeclaredFields } from '../utils/sdl-parser';
import {
  BundleLookup,
  FrontendModuleManifest,
  listFrontendManifests,
  loadModuleFrontend,
  lookupBundle,
} from './module-frontend';
import {
  ModuleEntry,
  ModuleHealthStatus,
  ModuleHealth,
  ModuleLoadResult,
  ModuleSecurityValidation,
  ModuleLoadOptions,
} from '../interfaces/module-registry.interface';

/** Platform-owned directives that modules must not redefine */
const PROTECTED_DIRECTIVES = new Set([
  'authentication', 'authorization', 'cypher', 'node', 'relationship',
  'query', 'mutation', 'subscription', 'filterable', 'settable',
  'selectable', 'jwt',
]);

/** Root type names that require 'extend type' syntax */
const ROOT_TYPE_NAMES = new Set(['Query', 'Mutation', 'Subscription']);

@Injectable()
export class ModuleRegistryService implements OnModuleInit {
  private readonly logger = new Logger(ModuleRegistryService.name);
  private customModules = new Map<string, ModuleEntry>();
  /** Module files (`<directory>/<file>`, or directories) the last full load could not load, allow-list refusals aside. */
  private moduleFilesFailed: string[] = [];
  private readonly config: GqlConfig;
  private readonly allowedModules: Set<string>;
  /** Each module's last answer to `getAttributeContributions`, as a copy, before validation. */
  private readonly contributionAnswers = new Map<string, unknown>();
  /** The answers that passed validation together, in prefix order. */
  private acceptedContributions: readonly AttributeContributions[] = Object.freeze([]);
  /** The accepted link contributions as they are served, recomputed with the accepted answers. */
  private linkFields: readonly LinkFieldContribution[] = Object.freeze([]);
  private linkItemFields: readonly LinkItemField[] = Object.freeze([]);
  /** The modules whose collected answer the last validation rejected. */
  private rejectedContributions: ReadonlySet<string> = new Set();
  /** The modules whose answer could not be read: the hook threw, timed out, or answered what is not plain data. */
  private readonly contributionsUnread = new Set<string>();
  /** Each module's last answer about the risk evidence it judges, before validation. */
  private readonly riskEvidenceAnswers = new Map<string, RiskEvidenceAnswer>();
  /** The accepted risk evidence key kinds and origins, each with the module that declared it. */
  private riskEvidenceKinds: ReadonlyMap<string, string> = new Map();
  private riskEvidenceOrigins: ReadonlyMap<string, string> = new Map();

  constructor(
    @Inject('NEO4J_DRIVER') private readonly neo4jDriver: any,
    private readonly moduleManagementService: ModuleManagementService,
    private readonly configService: ConfigService,
    private readonly databaseService: DatabaseService,
    private readonly templateCache: TemplateCacheService,
  ) {
    this.config = this.configService.get<GqlConfig>('gql')!;
    this.allowedModules = new Set(this.config.allowedModules.map(m => m.toLowerCase()));
    
    this.logger.log('Module Registry initialized', {
      customModulesPath: this.config.customModulesPath,
      allowedModulesCount: this.allowedModules.size,
      securityValidationEnabled: this.config.enableModuleSecurityValidation,
      hotReloadEnabled: this.config.enableModuleHotReload,
    });
  }

  async onModuleInit() {
    try {
      this.logger.log('Starting module initialization...');
      // An install records on each Module node whether the module declares judged link fields.
      this.moduleManagementService.setJudgedFieldsSource((moduleName) => this.declaresJudgedFields(moduleName));
      await this.loadModules();
      
      const moduleInstances = this.healthyModules();

      // When the embedder becomes ready after this install (its model still downloading or loading), the modules
      // installed without vectors are installed again.
      this.moduleManagementService.enableCatchUp(() => this.healthyModules());
      
      // MODULE_LOAD_FORCE=1 is an incident-recovery escape hatch that bypasses
      // the content-hash skip gate and reinstalls every module unconditionally.
      const force = process.env.MODULE_LOAD_FORCE === '1';
      if (force) {
        this.logger.warn(
          'MODULE_LOAD_FORCE active — content-hash skip disabled; all modules will reinstall',
        );
      }
      // A module file that failed to load is still on disk: the install must not take its module for removed.
      await this.moduleManagementService.updateAllModules(moduleInstances, {
        force,
        ...(this.moduleFilesFailed.length > 0 ? { modulesNotLoaded: [...this.moduleFilesFailed] } : {}),
      });
      
      this.logger.log('Module initialization completed', {
        totalModules: this.customModules.size,
        healthyModules: moduleInstances.size,
        unhealthyModules: this.customModules.size - moduleInstances.size,
      });
    } catch (error) {
      this.logger.error('Failed to initialize modules', {
        error: error.message,
        stack: error.stack,
      });
      throw error;
    }
  }

  /** The loaded modules that are healthy, by name. */
  private healthyModules(): Map<string, DTModule> {
    const modules = new Map<string, DTModule>();
    for (const [name, entry] of this.customModules) {
      if (entry.isHealthy) modules.set(name, entry.instance);
    }
    return modules;
  }

  /**
   * Checks if a module name matches the allowed modules whitelist.
   * Supports exact matches, '*' for all modules, and 'prefix*' for prefix matching.
   */
  private isModuleAllowed(moduleName: string): boolean {
    // If no whitelist configured, allow all
    if (this.allowedModules.size === 0) {
      return true;
    }

    // Check for global wildcard
    if (this.allowedModules.has('*')) {
      return true;
    }

    // Check for exact match (case-insensitive)
    const normalizedName = moduleName.toLowerCase();
    if (this.allowedModules.has(normalizedName)) {
      return true;
    }

    // Check for prefix patterns (e.g., 'aws-*', 'mitre-*')
    for (const pattern of this.allowedModules) {
      if (pattern.endsWith('*')) {
        const prefix = pattern.slice(0, -1);
        if (normalizedName.startsWith(prefix)) {
          return true;
        }
      }
    }

    return false;
  }

  /**
   * Validates module security before loading.
   */
  private async validateModuleSecurity(filePath: string, moduleName: string): Promise<ModuleSecurityValidation> {
    const validation: ModuleSecurityValidation = {
      isValid: true,
      errors: [],
      warnings: [],
    };

    try {
      // Skip security validation if disabled (development mode)
      if (!this.config.enableModuleSecurityValidation) {
        validation.warnings.push('Security validation disabled');
        return validation;
      }

      // Check if module is in whitelist (if whitelist is configured)
      if (!this.isModuleAllowed(moduleName)) {
        validation.isValid = false;
        validation.errors.push(`Module '${moduleName}' not in allowed modules list`);
        return validation;
      }

      // Check file permissions
      const stats = await fs.stat(filePath);
      if (stats.mode & 0o002) { // World writable
        validation.isValid = false;
        validation.errors.push('Module file is world writable');
      }

      // Check file size (prevent extremely large modules)
      const maxFileSize = 10 * 1024 * 1024; // 10MB
      if (stats.size > maxFileSize) {
        validation.warnings.push(`Module file is large (${Math.round(stats.size / 1024 / 1024)}MB)`);
      }

      // Check file age (warn about very old files)
      const daysSinceModified = (Date.now() - stats.mtime.getTime()) / (1000 * 60 * 60 * 24);
      if (daysSinceModified > 365) {
        validation.warnings.push(`Module file is old (${Math.round(daysSinceModified)} days)`);
      }

    } catch (error) {
      validation.isValid = false;
      validation.errors.push(`Security validation failed: ${safeErrorMessage(error)}`);
    }

    return validation;
  }

  /**
   * Validates module interface compliance.
   *
   * The module is authoritative for class `id`. Each class entry across the
   * 7 platform class-kind arrays MUST carry an `id`. Legacy modules that
   * omit `id` are tolerated through the backwards-compat fallback
   * ({@link stampMissingIds}) — the platform stamps a derived id and emits
   * a deprecation warning. Removed in the next major.
   */
  private async validateModuleInterface(moduleInstance: DTModule): Promise<boolean> {
    try {
      // Check if module implements required getMetadata method
      if (typeof moduleInstance.getMetadata !== 'function') {
        return false;
      }

      // Try to get metadata to ensure it works
      const metadata = await Promise.resolve(moduleInstance.getMetadata());
      if (!metadata || !metadata.name) {
        return false;
      }

      // Module-class contract: every class entry must carry a name;
      // a missing id is stamped via deriveClassId (backwards-compat).
      // A missing name is a hard failure — we have no derivation key
      // without it.
      return this.stampMissingIds(metadata);
    } catch (error) {
      this.logger.error('Module interface validation failed', {
        error: error.message,
      });
      return false;
    }
  }

  /**
   * Backwards-compat: stamp `deriveClassId(...)` on class entries that omit
   * `id` and emit a deprecation warning. Mutates `metadata` in place.
   *
   * Returns `false` if any class entry omits `name` (no derivation key) — a
   * hard validation failure. Otherwise returns `true`.
   *
   * Called from {@link loadModuleInternal} on the metadata it loads with, and
   * from {@link validateModuleInterface}.
   */
  private stampMissingIds(metadata: DTMetadata): boolean {
    const classKinds: ClassKind[] = [
      'analysisClasses',
      'componentClasses',
      'controlClasses',
      'dataClasses',
      'dataFlowClasses',
      'issueClasses',
      'securityBoundaryClasses',
    ];

    let stampedCount = 0;
    for (const kind of classKinds) {
      const arr = (metadata as any)[kind] as Array<{ id?: string; name?: string }> | undefined;
      if (!arr) continue;
      for (const entry of arr) {
        if (!entry.name) {
          this.logger.error('Module class entry missing name', {
            module: metadata.name,
            kind,
          });
          return false;
        }
        if (!entry.id) {
          entry.id = deriveClassId(metadata.name, kind, entry.name);
          stampedCount += 1;
        }
      }
    }

    if (stampedCount > 0) {
      this.logger.warn(
        `Module "${metadata.name}" returned ${stampedCount} class entries without id; ` +
          `platform stamped via deriveClassId. This fallback is removed in the next major — ` +
          `update the module to declare id explicitly.`,
        { module: metadata.name, stampedCount },
      );
    }

    return true;
  }

  /**
   * Validates a module's resolver map against its SDL fragment.
   * Returns only the valid entries; invalid ones are logged and skipped.
   */
  private validateModuleResolvers(
    moduleName: string,
    schemaFragment: string,
    resolverMap: ResolverMap,
  ): ResolverMap {
    // Step 1: SDL safety validation (also returns parsed AST to avoid re-parsing)
    const sdlValidation = this.validateModuleSDL(moduleName, schemaFragment);
    if (!sdlValidation.isValid) {
      this.logger.warn(
        `Module "${moduleName}" SDL validation failed -- all resolvers rejected`,
        { errors: sdlValidation.errors },
      );
      return {};
    }

    // Step 2: Extract declared fields from the already-parsed AST
    const declaredFields = extractDeclaredFields(sdlValidation.doc!);

    // Step 3: Validate each resolver against declared fields
    const validated: ResolverMap = {};
    for (const [typeName, fields] of Object.entries(resolverMap)) {
      if (typeName === 'Subscription') {
        this.logger.warn(
          `Module "${moduleName}" attempted to register Subscription resolvers -- ` +
          `not supported, skipping`,
        );
        continue;
      }

      validated[typeName] = {};
      for (const [fieldName, resolverFn] of Object.entries(fields)) {
        if (typeof resolverFn !== 'function') {
          this.logger.warn(
            `Module "${moduleName}": ${typeName}.${fieldName} is not a function -- skipping`,
          );
          continue;
        }
        if (!declaredFields.has(`${typeName}.${fieldName}`)) {
          this.logger.warn(
            `Module "${moduleName}": ${typeName}.${fieldName} not declared in SDL -- skipping`,
          );
          continue;
        }
        validated[typeName][fieldName] = resolverFn;
      }

      if (Object.keys(validated[typeName]).length === 0) {
        delete validated[typeName];
      }
    }

    return validated;
  }

  /**
   * Validates module SDL for safety before accepting resolvers.
   */
  private validateModuleSDL(
    moduleName: string,
    schemaFragment: string,
  ): { isValid: boolean; errors: string[]; doc?: DocumentNode } {
    const errors: string[] = [];
    let doc: DocumentNode | undefined;

    try {
      doc = parse(schemaFragment);

      for (const def of doc.definitions) {
        if (def.kind === Kind.DIRECTIVE_DEFINITION) {
          const directiveName = (def as DirectiveDefinitionNode).name.value;
          if (PROTECTED_DIRECTIVES.has(directiveName)) {
            errors.push(`Redefines protected directive @${directiveName}`);
          }
        }

        if (def.kind === Kind.SCHEMA_DEFINITION || def.kind === Kind.SCHEMA_EXTENSION) {
          errors.push('Schema definition/extension is not allowed in module SDL');
        }

        if (def.kind === Kind.OBJECT_TYPE_DEFINITION) {
          const typeName = (def as ObjectTypeDefinitionNode).name.value;
          if (ROOT_TYPE_NAMES.has(typeName)) {
            errors.push(
              `Uses 'type ${typeName}' instead of 'extend type ${typeName}' -- ` +
              `bare root type definitions can shadow the platform schema`,
            );
          }
        }
      }
    } catch (parseError) {
      errors.push(`SDL parse error: ${(parseError as Error)?.message}`);
    }

    return { isValid: errors.length === 0, errors, doc };
  }

  /**
   * Creates a secure Neo4j driver wrapper for modules.
   */
  private createSecureDriver(): any {
    // In production, we might want to create a restricted driver
    // For now, we'll use the full driver but log access
    return new Proxy(this.neo4jDriver, {
      get: (target, prop) => {
        if (prop === 'session') {
          return (...args: any[]) => {
            this.logger.debug('Module accessing Neo4j session', { args });
            return target.session(...args);
          };
        }
        return target[prop];
      }
    });
  }

  /**
   * Creates a module-specific logger instance.
   */
  private createModuleLogger(moduleName: string): Logger {
    return new Logger(`Module:${moduleName}`);
  }

  /**
   * Loads a single module with comprehensive error handling.
   */
  private async loadModuleWithRetry(
    filePath: string,
    options: ModuleLoadOptions = {}
  ): Promise<ModuleLoadResult> {
    const startTime = Date.now();
    const {
      maxRetries = 3,
      timeout = this.config.moduleLoadTimeout,
      skipSecurityValidation = false,
      forceReload = false
    } = options;

    const result: ModuleLoadResult = {
      success: false,
      loadTime: 0,
    };

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        this.logger.debug(`Loading module attempt ${attempt}`, { filePath });

        // Create timeout promise. Its timer is cleared once the race is decided: a pending one would hold the
        // process open for the rest of the timeout after every load that finished in time.
        let loadTimer: NodeJS.Timeout | undefined;
        const timeoutPromise = new Promise<never>((_, reject) => {
          loadTimer = setTimeout(() => reject(new Error('Module load timeout')), timeout);
        });

        // Load module with timeout. If the timeout wins the race, the losing load keeps
        // running and may still resolve to a live instance holding registered policy
        // engines — dispose it on arrival, or every timed-out-then-completed load
        // permanently strands its policy set on the WASM heap.
        const loadPromise = this.loadModuleInternal(filePath, skipSecurityValidation, forceReload);
        let raceLost = false;
        loadPromise
          .then((late) => {
            if (raceLost) this.disposeModule(late.module, late.metadata?.name ?? filePath);
          })
          .catch(() => { /* already surfaced by the race or the retry loop */ });
        const moduleData = await Promise.race([loadPromise, timeoutPromise])
          .catch((err) => {
            raceLost = true;
            throw err;
          })
          .finally(() => clearTimeout(loadTimer));

        result.success = true;
        result.module = moduleData.module;
        result.metadata = moduleData.metadata;
        if (moduleData.metadataUnavailable) result.metadataUnavailable = true;
        result.loadTime = Date.now() - startTime;

        this.logger.debug(`Module loaded successfully on attempt ${attempt}`, {
          filePath,
          loadTime: result.loadTime,
          moduleName: result.metadata?.name,
        });

        return result;

      } catch (error) {
        const isLastAttempt = attempt === maxRetries;
        
        this.logger.warn(`Module load attempt ${attempt} failed`, {
          filePath,
          attempt,
          maxRetries,
          error: error.message,
          isLastAttempt,
        });

        if (isLastAttempt) {
          result.error = safeErrorMessage(error);
          result.loadTime = Date.now() - startTime;
          return result;
        }

        // Wait before retry with exponential backoff
        const delay = Math.min(1000 * Math.pow(2, attempt - 1), 10000);
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }

    return result;
  }

  /**
   * Internal module loading logic.
   */
  private async loadModuleInternal(
    filePath: string,
    skipSecurityValidation: boolean,
    forceReload: boolean
  ): Promise<{ module: DTModule; metadata: DTMetadata; metadataUnavailable?: boolean }> {
    const moduleName = path.basename(path.dirname(filePath));

    // Security validation
    if (!skipSecurityValidation) {
      const securityValidation = await this.validateModuleSecurity(filePath, moduleName);
      
      if (securityValidation.warnings.length > 0) {
        this.logger.warn('Module security warnings', {
          filePath,
          moduleName,
          warnings: securityValidation.warnings,
        });
      }

      if (!securityValidation.isValid) {
        throw new Error(`Security validation failed: ${securityValidation.errors.join(', ')}`);
      }
    }

    // Clear require cache if force reload
    if (forceReload) {
      delete require.cache[require.resolve(filePath)];
    }

    // Load the module with require(), so its exports object is used as is: `exports.default`
    // is the module class whether or not the file sets the __esModule marker. A dynamic
    // import() would wrap an unmarked CommonJS module and hide that class behind another
    // `default`.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const customModule = require(filePath);
    const ModuleClass = customModule.default;

    if (!ModuleClass) {
      throw new Error('Module does not export default class');
    }

    // Create module instance with driver and logger
    const moduleLogger = this.createModuleLogger(moduleName);
    this.logger.debug('Creating module instance with logger', {
      moduleName,
      loggerContext: `Module:${moduleName}`,
    });
    
    const moduleInstance: DTModule = new ModuleClass(this.createSecureDriver(), moduleLogger);

    // Every exit below this point discards `moduleInstance`. Anything it allocated during
    // construction or getMetadata() — an in-process policy engine, for one — is unreachable
    // to the garbage collector, so hand it back before the reference goes out of scope.
    try {
      // Validate interface
      if (typeof moduleInstance.getMetadata !== 'function') {
        throw new Error('Module does not implement required DTModule interface');
      }

      // Get metadata. A throw here means the module's metadata source is unavailable (a LangGraph-
      // backed module with LangGraph unreachable): load it anyway, named after its directory, so its
      // schema and resolvers register. Class install stays skipped — the install path re-calls
      // getMetadata() and skips a module that throws — and the next boot retries. No retry here.
      let metadata: DTMetadata;
      try {
        metadata = await Promise.resolve(moduleInstance.getMetadata());
      } catch (error) {
        this.logger.warn('Module metadata unavailable at load — API registered, class install skipped this boot', {
          moduleName,
          error: error instanceof Error ? error.message : String(error),
        });
        return { module: moduleInstance, metadata: { name: moduleName, version: 'unknown' }, metadataUnavailable: true };
      }
      if (!metadata || !metadata.name) {
        throw new Error('Module does not implement required DTModule interface');
      }

      // Backwards-compat for legacy modules that omit ids: stamp derived ids
      // so downstream consumers see the canonical id-bearing shape (a class
      // entry without a name is a hard failure). Mutates metadata in place.
      if (!this.stampMissingIds(metadata)) {
        throw new Error('Module metadata stamping failed (class entry missing name)');
      }

      return { module: moduleInstance, metadata };
    } catch (error) {
      this.disposeModule(moduleInstance, moduleName);
      throw error;
    }
  }

  /**
   * Reads the module's frontend into the entry. A frontend that cannot be loaded is logged by
   * module name and left out; the module itself stays loaded.
   */
  private async attachFrontend(entry: ModuleEntry, moduleName: string): Promise<void> {
    try {
      const load = await loadModuleFrontend(path.dirname(entry.filePath));
      if (load.kind === 'loaded') {
        entry.frontend = load.asset;
        this.logger.log('Module frontend loaded', {
          moduleName,
          hash: load.asset.hash,
          size: load.asset.size,
          components: load.asset.manifest.components.length,
        });
      } else if (load.kind === 'refused') {
        this.logger.error('Module frontend not loaded', { moduleName, reason: load.reason });
      }
    } catch (error) {
      this.logger.error('Module frontend not loaded', { moduleName, error: safeErrorMessage(error) });
    }
  }

  /**
   * Release a module instance the registry is about to drop. Best-effort: a module that
   * throws from `dispose()` must not fail the load or reload that is discarding it.
   */
  private disposeModule(moduleInstance: DTModule | undefined, moduleName: string): void {
    try {
      moduleInstance?.dispose?.();
    } catch (error) {
      this.logger.warn('Module dispose failed', {
        moduleName,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private modulesLoaded = false;

  /**
   * Loads all modules from the custom modules directory.
   * Safe to call multiple times — skips loading if already done.
   */
  async loadModules() {
    if (this.modulesLoaded) return;
    this.modulesLoaded = true;
    const customModuleDir = path.isAbsolute(this.config.customModulesPath)
      ? this.config.customModulesPath
      : path.join(process.cwd(), this.config.customModulesPath);
    
    try {
      // Check if custom modules directory exists
      await fs.access(customModuleDir);
    } catch (error) {
      this.logger.warn('Custom modules directory not found', {
        path: customModuleDir,
        error: error.message,
      });
      return;
    }

    this.logger.log('Loading modules from directory', { customModuleDir });

    // Clear existing modules cache
    this.customModules.clear();

    try {
      // Get all subdirectories
      const entries = await fs.readdir(customModuleDir, { withFileTypes: true });
      const subDirs = entries
        .filter((dirent) => dirent.isDirectory())
        .map((dirent) => path.join(customModuleDir, dirent.name));

      let loadedCount = 0;
      let failedCount = 0;
      this.moduleFilesFailed = [];

      for (const subDir of subDirs) {
        try {
          // Find module files
          const files = await fs.readdir(subDir);
          const moduleFiles = files.filter((f) => f.endsWith('Module.js'));

          for (const file of moduleFiles) {
            const filePath = path.join(subDir, file);
            const loadResult = await this.loadModuleWithRetry(filePath);

            if (loadResult.success && loadResult.module && loadResult.metadata) {
              const moduleName = loadResult.metadata.name;

              // Check for duplicate modules
              if (this.customModules.has(moduleName)) {
                this.logger.warn('Duplicate module name detected', {
                  moduleName,
                  existingPath: this.customModules.get(moduleName)?.filePath,
                  newPath: filePath,
                });
                // The duplicate was fully loaded before its name was known, so it holds
                // live policy engines that only dispose() can free.
                this.disposeModule(loadResult.module, moduleName);
                continue;
              }

              // Create module entry
              const moduleEntry: ModuleEntry = {
                instance: loadResult.module,
                metadata: loadResult.metadata,
                loadedAt: new Date(),
                filePath,
                version: loadResult.metadata.version,
                loadAttempts: 1,
                isHealthy: true,
                ...(loadResult.metadataUnavailable ? { metadataUnavailable: true } : {}),
              };

              // Collect schema extension if the module provides one
              if (typeof loadResult.module.getSchemaExtension === 'function') {
                try {
                  const fragment = await loadResult.module.getSchemaExtension();
                  if (fragment?.trim()) {
                    moduleEntry.schemaFragment = fragment;
                    this.logger.log('Module provided schema extension', { moduleName });
                  }
                } catch (error) {
                  this.logger.warn('Failed to get schema extension from module', {
                    moduleName,
                    error: safeErrorMessage(error),
                  });
                }
              }

              // Collect custom resolvers if the module provides them
              if (
                moduleEntry.schemaFragment &&
                typeof loadResult.module.getResolvers === 'function'
              ) {
                try {
                  const resolverContext: ModuleResolverContext = {
                    driver: this.createSecureDriver(),
                    logger: new Logger(`Module:${moduleName}:Resolvers`),
                    databaseName: this.configService.get('database.name'),
                    // The platform's own memoized probe; rejects rather than guessing.
                    getEngine: () => this.databaseService.getEngineInfoStrict(),
                    // A read of what the registry serves, deeply frozen; read at each call, so a reload is seen.
                    linkFieldContributions: () => this.getLinkFieldContributions(),
                  };
                  const resolverMap = await loadResult.module.getResolvers(resolverContext);
                  if (resolverMap && Object.keys(resolverMap).length > 0) {
                    const validated = this.validateModuleResolvers(
                      moduleName,
                      moduleEntry.schemaFragment,
                      resolverMap,
                    );
                    if (Object.keys(validated).length > 0) {
                      moduleEntry.resolverMap = validated;
                      this.logger.log('Module provided custom resolvers', {
                        moduleName,
                        types: Object.keys(validated),
                        fieldCount: Object.values(validated)
                          .reduce((sum, fields) => sum + Object.keys(fields).length, 0),
                      });
                    }
                  }
                } catch (error) {
                  this.logger.warn('Failed to get resolvers from module', {
                    moduleName,
                    error: safeErrorMessage(error),
                  });
                  // Module remains healthy -- resolvers are optional
                }
              }

              await this.attachFrontend(moduleEntry, moduleName);
              this.customModules.set(moduleName, moduleEntry);
              loadedCount++;

              this.logger.log('Module loaded successfully', {
                moduleName,
                version: loadResult.metadata.version,
                filePath,
                loadTime: loadResult.loadTime,
              });
            } else {
              failedCount++;
              // A module the allow-list refuses counts as removed; any other failure leaves a module on disk.
              const refused = this.config.enableModuleSecurityValidation && !this.isModuleAllowed(path.basename(subDir));
              if (!refused) this.moduleFilesFailed.push(`${path.basename(subDir)}/${file}`);
              this.logger.error('Failed to load module', {
                filePath,
                error: loadResult.error,
                loadTime: loadResult.loadTime,
              });
            }
          }
        } catch (error) {
          this.logger.error('Failed to process module directory', {
            subDir,
            error: error.message,
          });
          failedCount++;
          this.moduleFilesFailed.push(path.basename(subDir));
        }
      }

      await Promise.all(
        Array.from(this.customModules, ([name, entry]) => this.collectContributions(name, entry.instance)),
      );
      this.applyContributions();
      this.riskEvidenceAnswers.clear();
      for (const [name, entry] of this.customModules) this.collectRiskEvidence(name, entry.instance);
      this.applyRiskEvidence();

      this.logger.log('Module loading completed', {
        totalAttempted: loadedCount + failedCount,
        successfullyLoaded: loadedCount,
        failed: failedCount,
        loadedModules: Array.from(this.customModules.keys()),
      });

    } catch (error) {
      this.logger.error('Failed to load modules', {
        customModuleDir,
        error: error.message,
        stack: error.stack,
      });
      throw error;
    }
  }

  /**
   * Reloads a module.
   * @param moduleName The name of the module
   * @returns The module instance
   */
  async reloadModule(moduleName: string): Promise<DTModule | null> {
    if (!this.config.enableModuleHotReload) {
      this.logger.warn('Module hot reload is disabled', { moduleName });
      return null;
    }

    this.logger.log('Attempting to reload module', { moduleName });

    try {
      const existingEntry = this.customModules.get(moduleName);
      const customModuleDir = path.isAbsolute(this.config.customModulesPath)
        ? this.config.customModulesPath
        : path.join(process.cwd(), this.config.customModulesPath);

      // Check if custom modules directory exists
      try {
        await fs.access(customModuleDir);
      } catch (error) {
        this.logger.error('Custom modules directory not accessible', {
          path: customModuleDir,
          error: error.message,
        });
        return null;
      }

      // Get all subdirectories
      const entries = await fs.readdir(customModuleDir, { withFileTypes: true });
      const subDirs = entries
        .filter((dirent) => dirent.isDirectory())
        .map((dirent) => path.join(customModuleDir, dirent.name));

      for (const subDir of subDirs) {
        try {
          const files = await fs.readdir(subDir);
          const moduleFiles = files.filter((f) => f.endsWith('Module.js'));

          for (const file of moduleFiles) {
            const filePath = path.join(subDir, file);
            
            // Load module with force reload
            const loadResult = await this.loadModuleWithRetry(filePath, {
              forceReload: true,
              maxRetries: 1,
            });

            if (loadResult.success && loadResult.metadata?.name !== moduleName) {
              // The reload walks every module file until the name matches, and each miss
              // was fully loaded (policy engines registered) before its name was known.
              // A discarded miss must be disposed, or every reload leaks the policy sets
              // of the modules walked past — the WASM heap is never reclaimed by GC.
              this.disposeModule(loadResult.module, loadResult.metadata?.name ?? filePath);
            }

            if (loadResult.success && loadResult.metadata?.name === moduleName) {
              // Update module entry
              const moduleEntry: ModuleEntry = {
                instance: loadResult.module!,
                metadata: loadResult.metadata,
                loadedAt: existingEntry?.loadedAt || new Date(),
                filePath,
                version: loadResult.metadata.version,
                lastReloadAt: new Date(),
                loadAttempts: (existingEntry?.loadAttempts || 0) + 1,
                isHealthy: true,
                ...(loadResult.metadataUnavailable ? { metadataUnavailable: true } : {}),
              };

              // The bundle, its hash and the compressed copies are replaced together with the
              // instance, so no URL carrying the old hash is ever answered with new bytes.
              await this.attachFrontend(moduleEntry, moduleName);

              // The new instance is live and about to replace the old one. Only now — a
              // failed reload above keeps the old instance serving, so disposing earlier
              // would tear down a module that is still in the registry.
              if (existingEntry && existingEntry.instance !== loadResult.module) {
                this.disposeModule(existingEntry.instance, moduleName);
              }

              this.customModules.set(moduleName, moduleEntry);

              // A reloaded module can change its fields, or start or stop sharing a prefix, and its
              // fields appear in other modules' classes: validate the whole set again and clear the
              // whole template cache.
              await this.collectContributions(moduleName, loadResult.module!);
              this.applyContributions();
              this.templateCache.clear();
              // The same for the risk evidence it judges: its kinds and origins can change, or start or stop
              // overlapping another module's.
              this.collectRiskEvidence(moduleName, loadResult.module!);
              this.applyRiskEvidence();

              this.logger.log('Module reloaded successfully', {
                moduleName,
                version: loadResult.metadata.version,
                filePath,
                loadTime: loadResult.loadTime,
                totalLoadAttempts: moduleEntry.loadAttempts,
              });

              return loadResult.module!;
            }
          }
        } catch (error) {
          this.logger.error('Failed to process directory during reload', {
            subDir,
            error: error.message,
          });
        }
      }

      this.logger.warn('Module not found during reload', { moduleName });
      return null;

    } catch (error) {
      this.logger.error('Failed to reload module', {
        moduleName,
        error: error.message,
        stack: error.stack,
      });
      return null;
    }
  }

  /**
   * Resets a module by id.
   * @param moduleId The id of the module
   * @returns True if the module was reset, false otherwise
   */
  async resetModuleById(moduleId: string): Promise<boolean> {
    this.logger.log('Attempting to reset module', { moduleId });

    try {
      // Get module info from database
      const moduleInfo = await this.moduleManagementService.getModuleInfoById(moduleId);
      if (!moduleInfo) {
        this.logger.error('Module not found in database', { moduleId });
        return false;
      }

      this.logger.log('Found module in database', {
        moduleId,
        moduleName: moduleInfo.name,
      });

      // Reload module
      const moduleInstance = await this.reloadModule(moduleInfo.name);
      if (!moduleInstance) {
        this.logger.error('Failed to reload module', {
          moduleId,
          moduleName: moduleInfo.name,
        });
        return false;
      }

      // Reset module in database
      await this.moduleManagementService.resetSingleModule(moduleInstance);

      this.logger.log('Module reset successfully', {
        moduleId,
        moduleName: moduleInfo.name,
      });

      return true;
    } catch (error) {
      this.logger.error('Failed to reset module', {
        moduleId,
        error: error.message,
        stack: error.stack,
      });
      return false;
    }
  }

  /**
   * The attribute contributions accepted from the loaded modules, in prefix order and deeply frozen. A module whose
   * answer failed validation, or that shares its prefix with another, contributes nothing.
   */
  getAttributeContributions(): readonly AttributeContributions[] {
    return this.acceptedContributions;
  }

  /**
   * The link-field contributions of the accepted answers, in prefix order, each with the platform's guide sentence
   * appended, deeply frozen. Served as they are by `linkFieldContributions`.
   */
  getLinkFieldContributions(): readonly LinkFieldContribution[] {
    return this.linkFields;
  }

  /**
   * The data item fields the holding views show, from the accepted answers' `holdingFields` contributions: each with
   * its schema and its contribution's category label, in prefix and declaration order, deeply frozen.
   */
  getLinkItemFields(): readonly LinkItemField[] {
    return this.linkItemFields;
  }

  /**
   * Asks one module for its attribute contributions and keeps a copy of the answer, or none. A null answer is none,
   * without a warning. A throw, a rejection, a value that is not plain data, or no answer within the module load
   * timeout is logged and leaves the module without contributions, its answer unread; the module itself stays loaded
   * and healthy. An answer that arrives after the timeout is ignored.
   */
  private async collectContributions(moduleName: string, instance: DTModule): Promise<void> {
    this.contributionAnswers.delete(moduleName);
    this.contributionsUnread.delete(moduleName);
    if (typeof instance?.getAttributeContributions !== 'function') return;

    const timeoutMs = this.config.moduleLoadTimeout;
    let timer: NodeJS.Timeout | undefined;
    try {
      const answer = await Promise.race([
        Promise.resolve().then(() => instance.getAttributeContributions!()),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error(`no answer within ${timeoutMs} ms`)), timeoutMs);
        }),
      ]);
      // Null: the module contributes nothing (a file module without its link-fields file), which is not a rejection.
      if (answer === null) return;
      const snapshot = snapshotAnswer(answer);
      if ('reason' in snapshot) {
        this.contributionsUnread.add(moduleName);
        this.logger.warn('Attribute contributions rejected', { moduleName, reason: snapshot.reason });
        return;
      }
      this.contributionAnswers.set(moduleName, snapshot.answer);
    } catch (error) {
      this.contributionsUnread.add(moduleName);
      this.logger.warn('Attribute contributions rejected', {
        moduleName,
        reason: `the hook failed: ${safeErrorMessage(error)}`,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  /** Validates every collected answer together and installs what passes; logs each module that does not. */
  private applyContributions(): void {
    const { accepted, rejected } = validateContributions(this.contributionAnswers);
    for (const rejection of rejected) {
      this.logger.warn('Attribute contributions rejected', rejection);
    }
    this.acceptedContributions = accepted;
    this.rejectedContributions = new Set(rejected.map((rejection) => rejection.moduleName));
    this.linkFields = linkFieldContributions(accepted);
    this.linkItemFields = linkItemFieldContributions(accepted);
  }

  /** Reads one module's risk evidence declaration and keeps the answer; a module without the members is forgotten. */
  private collectRiskEvidence(moduleName: string, instance: DTModule): void {
    const answer = collectRiskEvidenceAnswer(instance);
    if (answer.hasDeclaration || answer.hasValidator) this.riskEvidenceAnswers.set(moduleName, answer);
    else this.riskEvidenceAnswers.delete(moduleName);
  }

  /** Validates every module's declaration together and installs what passes; logs each module refused. */
  private applyRiskEvidence(): void {
    const { kinds, origins, rejected } = validateRiskEvidenceDeclarations(this.riskEvidenceAnswers);
    for (const rejection of rejected) {
      this.logger.warn('Risk evidence declaration rejected', { ...rejection });
    }
    this.riskEvidenceKinds = kinds;
    this.riskEvidenceOrigins = origins;
  }

  /**
   * The module that judges risk evidence of `kind` (exact case): loaded, healthy, and with an accepted declaration.
   * Looked up by name at call time, so a reload takes effect at once. null when there is none.
   */
  getRiskEvidenceJudge(kind: string): { moduleName: string; module: DTModule } | null {
    const moduleName = this.riskEvidenceKinds.get(kind);
    if (moduleName === undefined) return null;
    const module = this.getModuleByName(moduleName);
    return module ? { moduleName, module } : null;
  }

  /** The risk origins the loaded, healthy modules add, each with its module. */
  getRiskOrigins(): ReadonlyMap<string, string> {
    const origins = new Map<string, string>();
    for (const [origin, moduleName] of this.riskEvidenceOrigins) {
      if (this.getModuleByName(moduleName)) origins.set(origin, moduleName);
    }
    return origins;
  }

  /**
   * Whether the module declares judged link fields, as an install records it on the Module node: true when its last
   * answer declares judged keys, accepted or not; false when it has no hook, answered null or declares none; undefined
   * when its answer could not be read (the hook threw, did not answer in time, or answered what is not plain data).
   */
  declaresJudgedFields(moduleName: string): boolean | undefined {
    if (this.contributionsUnread.has(moduleName)) return undefined;
    const answer = this.contributionAnswers.get(moduleName) as { linkContributions?: unknown } | undefined;
    const links = answer && typeof answer === 'object' ? answer.linkContributions : undefined;
    return Array.isArray(links) && links.some((link) => Array.isArray((link as { judged?: unknown })?.judged) && (link as { judged: unknown[] }).judged.length > 0);
  }

  /** Whether the module answered with contributions and its answer was accepted. */
  contributionAccepted(moduleName: string): boolean {
    return this.contributionAnswers.has(moduleName) && !this.rejectedContributions.has(moduleName);
  }

  /**
   * Gets a module by name.
   * @param name The name of the module
   * @returns The module instance
   */
  getModuleByName(name: string): DTModule | undefined {
    const entry = this.customModules.get(name);
    return entry?.isHealthy ? entry.instance : undefined;
  }

  /**
   * The version of the module this instance has loaded, as its metadata reported it; undefined when the module is not
   * loaded and healthy, or reported none. What this instance evaluates with, which the graph's `:Module.version` (what
   * the last install wrote) may not be during a rolling deployment.
   */
  getLoadedModuleVersion(name: string): string | undefined {
    const entry = this.customModules.get(name);
    const version = entry?.isHealthy ? entry.version : undefined;
    // A module whose metadata could not be read is registered as 'unknown': no version to vouch for.
    return typeof version === 'string' && version.length > 0 && version !== 'unknown' ? version : undefined;
  }

  /**
   * Gets all modules (backward compatibility).
   * @returns All healthy modules
   */
  getAllModules(): Map<string, DTModule> {
    const modules = new Map<string, DTModule>();
    for (const [name, entry] of this.customModules) {
      if (entry.isHealthy) {
        modules.set(name, entry.instance);
      }
    }
    return modules;
  }

  /**
   * Gets all module entries with full metadata.
   * @returns All module entries
   */
  getAllModuleEntries(): Map<string, ModuleEntry> {
    return new Map(this.customModules);
  }

  /** The frontends the UI can load: allowed modules with a frontend. */
  getFrontendManifests(): FrontendModuleManifest[] {
    return listFrontendManifests(this.customModules, (name) => this.isModuleAllowed(name));
  }

  /** The current bundle of `moduleName`, if `hash` names it. */
  findFrontendBundle(moduleName: string, hash: string): BundleLookup {
    return lookupBundle(this.customModules, (name) => this.isModuleAllowed(name), moduleName, hash);
  }

  /**
   * Gets GraphQL schema fragments from all healthy modules that provide them.
   * @returns Array of GraphQL SDL strings
   */
  getSchemaFragments(): string[] {
    const fragments: string[] = [];
    for (const [name, entry] of this.customModules) {
      if (entry.isHealthy && entry.schemaFragment) {
        fragments.push(entry.schemaFragment);
        this.logger.debug('Including schema fragment from module', { moduleName: name });
      }
    }
    return fragments;
  }

  /**
   * Gets custom resolver maps from all healthy modules that provide them.
   * Returns them in deterministic order (sorted by module name) so that
   * cross-module collision resolution is predictable.
   */
  getModuleResolvers(): Array<{ moduleName: string; resolvers: ResolverMap }> {
    const result: Array<{ moduleName: string; resolvers: ResolverMap }> = [];

    const sortedEntries = Array.from(this.customModules.entries())
      .sort(([a], [b]) => a.localeCompare(b));

    for (const [name, entry] of sortedEntries) {
      if (entry.isHealthy && entry.resolverMap) {
        result.push({ moduleName: name, resolvers: entry.resolverMap });
      }
    }
    return result;
  }

  /**
   * Gets module health status.
   * @returns Comprehensive health status of all modules
   */
  async getModuleHealth(): Promise<ModuleHealthStatus> {
    const healthStatus: ModuleHealthStatus = {
      totalModules: this.customModules.size,
      healthyModules: 0,
      unhealthyModules: 0,
      lastCheckAt: new Date(),
      modules: [],
    };

    for (const [name, entry] of this.customModules) {
      const moduleHealth: ModuleHealth = {
        name,
        status: 'healthy',
        loadedAt: entry.loadedAt,
        version: entry.version,
        lastHealthCheck: new Date(),
      };

      let healthTimer: NodeJS.Timeout | undefined;
      try {
        // Test module basic functionality
        const metadata = await Promise.race([
          Promise.resolve(entry.instance.getMetadata()),
          new Promise<never>((_, reject) => {
            healthTimer = setTimeout(() => reject(new Error('Health check timeout')), 5000);
          }),
        ]).finally(() => clearTimeout(healthTimer)) as DTMetadata;

        if (!metadata || !metadata.name) {
          throw new Error('Invalid metadata returned');
        }

        moduleHealth.status = 'healthy';
        healthStatus.healthyModules++;
        
        // Update entry health status
        entry.isHealthy = true;

      } catch (error) {
        moduleHealth.status = 'unhealthy';
        moduleHealth.error = safeErrorMessage(error);
        healthStatus.unhealthyModules++;
        
        // Update entry health status
        entry.isHealthy = false;

        this.logger.warn('Module health check failed', {
          moduleName: name,
          error: error.message,
        });
      }

      healthStatus.modules.push(moduleHealth);
    }

    this.logger.debug('Module health check completed', {
      totalModules: healthStatus.totalModules,
      healthyModules: healthStatus.healthyModules,
      unhealthyModules: healthStatus.unhealthyModules,
    });

    return healthStatus;
  }

  /**
   * Gets module statistics for monitoring.
   */
  getModuleStatistics() {
    const stats = {
      totalModules: this.customModules.size,
      healthyModules: 0,
      unhealthyModules: 0,
      oldestModule: null as Date | null,
      newestModule: null as Date | null,
      totalLoadAttempts: 0,
      modulesByVersion: new Map<string, number>(),
    };

    for (const [name, entry] of this.customModules) {
      if (entry.isHealthy) {
        stats.healthyModules++;
      } else {
        stats.unhealthyModules++;
      }

      stats.totalLoadAttempts += entry.loadAttempts;

      // Track oldest and newest modules
      if (!stats.oldestModule || entry.loadedAt < stats.oldestModule) {
        stats.oldestModule = entry.loadedAt;
      }
      if (!stats.newestModule || entry.loadedAt > stats.newestModule) {
        stats.newestModule = entry.loadedAt;
      }

      // Track versions
      if (entry.version) {
        const count = stats.modulesByVersion.get(entry.version) || 0;
        stats.modulesByVersion.set(entry.version, count + 1);
      }
    }

    return stats;
  }

  /**
   * Performs a health check on a specific module.
   */
  async checkModuleHealth(moduleName: string): Promise<ModuleHealth> {
    const entry = this.customModules.get(moduleName);
    
    if (!entry) {
      return {
        name: moduleName,
        status: 'failed',
        error: 'Module not found',
        lastHealthCheck: new Date(),
      };
    }

    const moduleHealth: ModuleHealth = {
      name: moduleName,
      status: 'loading',
      loadedAt: entry.loadedAt,
      version: entry.version,
      lastHealthCheck: new Date(),
    };

    let healthTimer: NodeJS.Timeout | undefined;
    try {
      // Test module functionality with timeout
      const metadata = await Promise.race([
        Promise.resolve(entry.instance.getMetadata()),
        new Promise<never>((_, reject) => {
          healthTimer = setTimeout(() => reject(new Error('Health check timeout')), 5000);
        }),
      ]).finally(() => clearTimeout(healthTimer)) as DTMetadata;

      if (!metadata || !metadata.name) {
        throw new Error('Invalid metadata returned');
      }

      moduleHealth.status = 'healthy';
      entry.isHealthy = true;

      this.logger.debug('Module health check passed', {
        moduleName,
        version: entry.version,
      });

    } catch (error) {
      moduleHealth.status = 'unhealthy';
      moduleHealth.error = safeErrorMessage(error);
      entry.isHealthy = false;

      this.logger.warn('Module health check failed', {
        moduleName,
        error: error.message,
      });
    }

    return moduleHealth;
  }
}
