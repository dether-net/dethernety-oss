import * as fs from 'fs';
import * as path from 'path';
import { Logger } from '@nestjs/common';
import { AttributeContributions, DTModule, DTMetadata, Countermeasure, Exposure, DbOps } from './index';
import { EmbeddingFileCache } from './embedding-file-cache';
import { RegoEngine } from './rego-engine';
import { mapExposureFinding, mapCountermeasureFinding } from './rego-mapping';
import { NO_POLICY_HASH, decodePolicySource, policySourceHash } from './policy-hash';
import { classTypeFromPath, withOperationContent, withOperationFields, withoutPlatformAttributes } from './operation-fields';
import { HeldInput, heldPolicyInput } from './policy-input';

/**
 * V2 classType folder mapping.
 * Maps DTMetadata keys to the directory names used by Studio-generated module data.
 */
const CLASS_TYPES = [
  { key: 'componentClasses', dir: 'component' },
  { key: 'dataFlowClasses', dir: 'dataFlow' },
  { key: 'securityBoundaryClasses', dir: 'securityBoundary' },
  { key: 'controlClasses', dir: 'control' },
  { key: 'dataClasses', dir: 'data' },
  { key: 'issueClasses', dir: 'issue' },
] as const;

/** Valid ComponentType values from the GraphQL schema for component classes. */
const VALID_COMPONENT_TYPES = new Set(['PROCESS', 'EXTERNAL_ENTITY', 'STORE']);

/** Forced type overrides for non-component classTypes whose type must match the GraphQL enum. */
const FORCED_TYPES: Record<string, string> = {
  dataFlow: 'DATA_FLOW',
  securityBoundary: 'SECURITY_BOUNDARY',
  control: 'CONTROL',
  data: 'DATA',
};

/** Fallback template for classes without a schema.json file. */
const FALLBACK_TEMPLATE = {
  schema: {
    type: 'object',
    properties: {
      description: {
        type: 'string',
        title: 'Description',
        description: 'Describe this component and its role in the architecture.',
      },
      attributes: {
        type: 'array',
        title: 'Attributes',
        description: 'Custom attributes for this component.',
        items: {
          type: 'object',
          properties: {
            attribute: { type: 'string', title: 'Attribute' },
            value: { type: 'string', title: 'Value' },
          },
        },
      },
    },
  },
  uischema: {
    type: 'Categorization',
    elements: [
      {
        type: 'Category',
        label: 'General',
        elements: [
          {
            type: 'Control',
            scope: '#/properties/description',
            options: { multi: true },
          },
          {
            type: 'Control',
            scope: '#/properties/attributes',
          },
        ],
      },
    ],
  },
};

/** Fallback guide for classes without a guide.json file. */
const FALLBACK_GUIDE = [
  {
    option_name: 'description',
    option_description: 'A free-text description of this component, its purpose, and how it fits into the overall architecture.',
    security_impact: 'Provides context for threat analysis. A clear description helps identify applicable threats and attack vectors.',
    how_to_obtain: [
      {
        type: 'documentation',
        instruction: 'Review existing architecture documentation, design documents, or runbooks for a description of this component.',
        command: null,
        file_path: null,
        navigation: null,
        expected_output: 'A concise paragraph describing the component purpose and responsibilities.',
      },
    ],
  },
  {
    option_name: 'attributes',
    option_description: 'A list of key-value pairs capturing security-relevant properties of this component that are not covered by a dedicated configuration schema.',
    security_impact: 'Custom attributes allow you to record any security-relevant configuration detail. These values can inform manual risk assessment even when automated policy evaluation is not available.',
    how_to_obtain: [
      {
        type: 'documentation',
        instruction: 'Identify security-relevant properties from the component configuration, deployment manifests, or operational runbooks and record them as attribute/value pairs.',
        command: null,
        file_path: null,
        navigation: null,
        expected_output: 'One or more attribute/value pairs, e.g. attribute: "tls_enabled", value: "true".',
      },
    ],
  },
];

/** The file in a module's data directory that declares its link fields. */
export const LINK_FIELDS_FILE = 'link-fields.json';

/**
 * The file-data module base class. Policies evaluate through the in-process Regorus WASM
 * engine — one engine per class, registered eagerly at load, freed on `dispose()`.
 *
 * The "Opa" in the name is historical: the class predates the in-process engine and every
 * shipped module extends it by this name, so the name outlived the OPA server it once
 * talked to.
 */
export class DtFileOpaModule implements DTModule {
  private readonly moduleDataDir: string;
  private readonly moduleName: string;
  private readonly dbOps: DbOps;
  private readonly logger: Logger;
  private readonly embeddingCache: EmbeddingFileCache;
  private readonly regoEngine = new RegoEngine();

  /**
   * Cumulative since construction; appended to every `getMetadata completed` log line,
   * which the platform health-probes continuously — the counters are the observability
   * for an engine that is otherwise silent in-process. A rise in `halts` (evaluation
   * throws) is the leading regression indicator.
   */
  private readonly stats = {
    evaluations: 0,
    findingsServed: 0,
    halts: 0,
  };

  constructor(moduleDataDir: string, moduleName: string, driver: any, logger?: Logger) {
    this.moduleDataDir = moduleDataDir;
    this.moduleName = moduleName;
    this.dbOps = new DbOps(driver);
    this.logger = logger || new Logger('DtFileOpaModule');

    this.embeddingCache = new EmbeddingFileCache({
      moduleDataDir: path.join(this.moduleDataDir, this.moduleName),
      classTypeDirs: CLASS_TYPES.map((t) => t.dir),
      classDefinitionFile: 'class.json',
      logger: {
        warn: (msg, meta) => this.logger.warn(msg, meta ?? {}),
      },
    });

    this.logger.log('DtFileOpaModule initialized', {
      moduleName: this.moduleName,
      moduleDataDir: this.moduleDataDir,
    });
  }

  /**
   * Free the in-process Rego engines. The platform calls this before discarding the
   * instance; without it every module reload would strand its policies on the WASM heap,
   * which the garbage collector never reclaims.
   */
  dispose(): void {
    this.regoEngine.dispose();
  }

  /**
   * Return a pre-computed embedding vector for a class by name, if shipped
   * with the module at {classDir}/embeddings/{modelSlug}.json. Returns null
   * when no vector is available — the platform falls back to on-the-fly
   * embedding for that class.
   */
  getEmbedding(className: string, embeddingModel: string): number[] | null {
    return this.embeddingCache.get(className, embeddingModel);
  }

  // ---------------------------------------------------------------------------
  // Path safety
  // ---------------------------------------------------------------------------

  private validateModulePath(filePath: string): void {
    const resolved = path.resolve(filePath);
    const moduleBase = path.resolve(this.moduleDataDir);
    if (!resolved.startsWith(moduleBase + path.sep) && resolved !== moduleBase) {
      throw new Error('Path traversal detected: path escapes module directory');
    }
  }

  // ---------------------------------------------------------------------------
  // Directory / file helpers
  // ---------------------------------------------------------------------------

  private getClassDirectories(classesDir: string): string[] | null {
    if (fs.existsSync(classesDir)) {
      const entries = fs.readdirSync(classesDir, { withFileTypes: true });
      return entries
        .filter((entry: any) => entry.isDirectory())
        .map((entry: any) => entry.name);
    }
    return null;
  }

  private getClassMetaData(classDir: string): any | null {
    this.validateModulePath(classDir);
    const classJsonPath = path.join(classDir, 'class.json');
    if (!fs.existsSync(classJsonPath)) {
      this.logger.warn(`class.json not found in ${classDir}, skipping`);
      return null;
    }
    try {
      const raw = fs.readFileSync(classJsonPath, 'utf8');
      const classData = JSON.parse(raw);
      classData.path = path.relative(this.moduleDataDir, classDir);
      return classData;
    } catch (err: unknown) {
      this.logger.error(`Error parsing class.json in ${classDir}`, {
        error: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
  }

  // ---------------------------------------------------------------------------
  // DTModule interface
  // ---------------------------------------------------------------------------

  /**
   * The link fields the module's data declares in `data/<name>/link-fields.json`: `{ prefix, linkContributions }`,
   * served with no class contributions. Null only when the file does not exist. Read at each call, so a reload serves a
   * changed file. A file that cannot be read, does not parse or is not of that shape throws, and the platform then
   * gives the module no contributions. What the answer holds is checked by the platform's registry, not here. A
   * subclass that overrides this hook must call it and merge the answers, or the file is ignored.
   */
  async getAttributeContributions(): Promise<AttributeContributions | null> {
    const file = path.join(this.moduleDataDir, this.moduleName, LINK_FIELDS_FILE);
    this.validateModulePath(file);
    let text: string;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') return null;
      throw new Error(`${LINK_FIELDS_FILE} cannot be read (${code ?? 'unknown error'})`);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(`${LINK_FIELDS_FILE} does not parse`);
    }
    const members = typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? Object.keys(parsed).sort() : null;
    if (members === null || members.join(',') !== 'linkContributions,prefix') {
      throw new Error(`${LINK_FIELDS_FILE} must be an object of exactly prefix and linkContributions`);
    }
    const { prefix, linkContributions } = parsed as AttributeContributions;
    return { prefix, contributions: [], linkContributions };
  }

  async getMetadata(): Promise<DTMetadata> {
    const startTime = Date.now();
    const moduleDir = path.join(this.moduleDataDir, this.moduleName);
    const moduleJsonPath = path.join(moduleDir, 'module.json');

    if (!fs.existsSync(moduleJsonPath)) {
      throw new Error(`module.json not found: ${moduleJsonPath}`);
    }

    let moduleJson: any;
    try {
      moduleJson = JSON.parse(fs.readFileSync(moduleJsonPath, 'utf8'));
    } catch (err: unknown) {
      this.logger.error('Error parsing module.json', {
        moduleName: this.moduleName,
        error: err instanceof Error ? err.message : String(err),
      });
      throw new Error('Unable to parse module.json');
    }

    const metadata: DTMetadata = {
      name: moduleJson.name,
      description: moduleJson.description,
      version: moduleJson.version,
      contentHash: moduleJson.contentHash,
    };

    // Registration remembers which keys survived, so the prune below can free anything
    // that no longer exists on disk.
    const registeredKeys = new Set<string>();
    const registerFailures: { key: string; error: string }[] = [];

    for (const classType of CLASS_TYPES) {
      const classesDir = path.join(moduleDir, classType.dir);
      if (!fs.existsSync(classesDir)) continue;

      const classDirs = this.getClassDirectories(classesDir);
      if (!classDirs || classDirs.length === 0) continue;

      const classDataList: any[] = [];

      for (const className of classDirs) {
        const classDir = path.join(classesDir, className);
        const classMetadata = this.getClassMetaData(classDir);
        if (!classMetadata) continue;

        // Normalize type to match the GraphQL ComponentType enum
        const forcedType = FORCED_TYPES[classType.dir];
        if (forcedType) {
          classMetadata.type = forcedType;
        } else if (classType.dir === 'component') {
          const rawType = String(classMetadata.type || '').toUpperCase();
          if (!VALID_COMPONENT_TYPES.has(rawType)) {
            this.logger.warn(`Skipping component class "${classMetadata.name}": invalid type "${classMetadata.type}" (expected one of: ${[...VALID_COMPONENT_TYPES].join(', ')})`, { moduleName: this.moduleName });
            continue;
          }
          classMetadata.type = rawType;
        }

        classDataList.push(classMetadata);

        // Issue classes carry no exposures/countermeasures, so a stray policies.rego
        // under an issue class is never registered.
        if (classType.dir !== 'issue') {
          // `policyHash` names what an evaluation of this class compiles, so the platform can
          // tell which instances were evaluated under an older policy. A class with no policy
          // gets the hash of the empty source; one whose policy failed to register gets none.
          classMetadata.policyHash = NO_POLICY_HASH;
          const policiesPath = path.join(classDir, 'policies.rego');
          this.validateModulePath(policiesPath);
          if (fs.existsSync(policiesPath)) {
            const text = fs.readFileSync(policiesPath, 'utf8');
            const raw = decodePolicySource(text.trim());
            if (raw) {
              // Eager, so a policy that cannot be parsed or is not self-contained is
              // reported here rather than at the first analysis that needs it.
              const key = RegoEngine.keyFor(classMetadata.path);
              try {
                this.regoEngine.register(key, raw);
                registeredKeys.add(key);
                classMetadata.policyHash = policySourceHash(text);
              } catch (err: unknown) {
                delete classMetadata.policyHash;
                registerFailures.push({ key, error: err instanceof Error ? err.message : String(err) });
              }
            }
          }
        }
      }

      (metadata as any)[classType.key] = classDataList;
    }

    // A class whose policy failed to register is absent from `registeredKeys`, so its
    // stale engine (if any) is freed here and every evaluation of it will throw:
    // a class with a broken policy must fail loudly, not answer from an older one.
    const freed = this.regoEngine.prune(registeredKeys);
    if (registerFailures.length > 0) {
      this.logger.error('Rego policies failed to register; those classes will throw when evaluated', {
        moduleName: this.moduleName,
        failures: registerFailures.length,
        classes: registerFailures.map((f) => f.key),
        errors: registerFailures.map((f) => f.error),
      });
    }
    if (freed > 0) {
      this.logger.log('Freed Rego engines for classes no longer present', {
        moduleName: this.moduleName,
        freed,
      });
    }

    const duration = Date.now() - startTime;
    // The platform health-probes getMetadata() continuously, so the cumulative counters
    // on this existing log line are the engine's heartbeat — no extra infrastructure.
    this.logger.log('getMetadata completed', {
      moduleName: this.moduleName,
      duration: `${duration}ms`,
      stats: this.stats,
      totalPolicies: registeredKeys.size,
      componentClasses: metadata.componentClasses?.length || 0,
      dataFlowClasses: metadata.dataFlowClasses?.length || 0,
      securityBoundaryClasses: metadata.securityBoundaryClasses?.length || 0,
      controlClasses: metadata.controlClasses?.length || 0,
      dataClasses: metadata.dataClasses?.length || 0,
      issueClasses: metadata.issueClasses?.length || 0,
    });

    return metadata;
  }

  // No getModuleTemplate: the only module-wide setting ever offered was the OPA compile
  // server URL, which the in-process engine made meaningless. The platform's template
  // resolver answers its documented fallback for modules without one.

  async getClassTemplate(id: string, token?: string): Promise<string> {
    const classDataPath = await this.dbOps.getAttribute(id, 'path');
    const schemaPath = path.join(this.moduleDataDir, classDataPath, 'schema.json');
    this.validateModulePath(schemaPath);

    if (!fs.existsSync(schemaPath)) {
      return JSON.stringify(FALLBACK_TEMPLATE);
    }

    const raw = fs.readFileSync(schemaPath, 'utf8');
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return raw;
    }
    // Normalize uiSchema → uischema (platform convention)
    if (parsed?.uiSchema && !parsed.uischema) {
      parsed.uischema = parsed.uiSchema;
      delete parsed.uiSchema;
    }
    // Outside the parse's catch: a template this cannot extend must not be served unread.
    return JSON.stringify(withOperationFields(parsed, classTypeFromPath(classDataPath)));
  }

  async getClassGuide(id: string, token?: string): Promise<string> {
    const classDataPath = await this.dbOps.getAttribute(id, 'path');
    const guidePath = path.join(this.moduleDataDir, classDataPath, 'guide.json');
    this.validateModulePath(guidePath);

    if (!fs.existsSync(guidePath)) {
      return JSON.stringify(FALLBACK_GUIDE);
    }
    return withOperationContent('guide', fs.readFileSync(guidePath, 'utf8'), classTypeFromPath(classDataPath));
  }

  /**
   * Evaluate one rule of a class's policy in-process, on the input `inputFor` builds from the class path.
   *
   * Returns `null` when there is nothing to evaluate — no `policies.rego`, or an empty
   * one — and the caller yields no findings. A real evaluation failure throws
   * (`RegoEngine.evaluate` is fail-loud), so `null` never doubles as an error. The input is
   * built before the policy file is looked at, so a failure to build it always throws.
   */
  private async evaluatePolicy(
    classId: string,
    rule: 'exposures' | 'countermeasures' | 'held_exposures',
    inputFor: (classDataPath: string) => Promise<unknown>,
  ): Promise<any[] | null> {
    const classDataPath = await this.dbOps.getAttribute(classId, 'path');
    const policiesPath = path.join(this.moduleDataDir, classDataPath, 'policies.rego');
    this.validateModulePath(policiesPath);

    const input = await inputFor(classDataPath);

    if (!fs.existsSync(policiesPath)) {
      // Held rules are evaluated once per held item, and most data classes have none: not worth a warning each time.
      if (rule === 'held_exposures') this.logger.debug(`Policies file not found: ${policiesPath}`);
      else this.logger.warn(`Policies file not found: ${policiesPath}`);
      return null;
    }

    // Read as getMetadata reads it, so a policy registered here hashes to the value the metadata reports.
    const regoContent = decodePolicySource(fs.readFileSync(policiesPath, 'utf-8').trim());
    if (!regoContent) return null;

    const key = RegoEngine.keyFor(classDataPath);
    if (!this.regoEngine.has(key)) {
      // getMetadata registers every class, and the platform calls it before an instance
      // serves anything — but a caller that constructs a module and evaluates straight
      // away would otherwise hit an unregistered package, which `evalQuery` answers with
      // `undefined`: a silent "no findings". Register from the source just read instead.
      // Cheap (the file is already in hand) and it cannot fail open, because `register`
      // throws on a policy it cannot parse or isolate.
      this.logger.warn('Policy was not registered at load; registering it on first use', {
        moduleName: this.moduleName,
        class: key,
      });
      this.regoEngine.register(key, regoContent);
    }
    let findings: any[];
    try {
      findings = this.regoEngine.evaluate(key, rule, input);
    } catch (err: unknown) {
      this.stats.halts += 1;
      throw err;
    }
    this.stats.evaluations += 1;
    this.stats.findingsServed += findings.length;
    return findings;
  }

  /**
   * The input builder of an element rule: the element's attributes without the platform-served fields. A missing
   * *element* (no graph node) throws: reporting a non-existent element as "no findings" would fabricate a clean result,
   * the same not-evaluated contract `DtRemoteModule.evaluate` enforces. An element that exists without
   * instantiation attributes arrives as `{}` and evaluates normally.
   */
  private elementInput(id: string, classId: string): () => Promise<Record<string, unknown>> {
    return async () => {
      const attributes = await this.dbOps.getInstantiationAttributes(id, classId);
      if (attributes === null) {
        throw new Error(`Element "${id}" was not found for evaluation`);
      }
      return withoutPlatformAttributes(attributes);
    };
  }

  /** True when a class path is `<this module>/data/<class>`, the path `getMetadata` gives this module's data classes. */
  private isOwnDataClass(classDataPath: unknown): boolean {
    if (typeof classDataPath !== 'string') return false;
    const segments = classDataPath.split(/[\\/]+/).filter(Boolean);
    return segments.length === 3 && segments[0] === this.moduleName && segments[1] === 'data';
  }

  /** Named raw `exposures` or `held_exposures` findings, projected. */
  private toExposures(result: any[], classId: string): Exposure[] {
    return result
      .filter((e: any) => e.name)
      .map((e: any) =>
        mapExposureFinding(e, (rawValue, exposureName) =>
          this.logger.warn('Invalid attackVector in policy output, defaulting to UNSPECIFIED', {
            moduleName: this.moduleName, rawValue, exposureName,
            classId,
          }),
        ),
      );
  }

  /**
   * The hash of the policy `classId` evaluates with now: the source its engine holds, the empty source's hash when the
   * class has no policy, and undefined when its policy failed to register — the same values `getMetadata` reports.
   */
  async getPolicyHash(classId: string): Promise<string | undefined> {
    try {
      const classDataPath = await this.dbOps.getAttribute(classId, 'path');
      const key = RegoEngine.keyFor(classDataPath);
      if (this.regoEngine.has(key)) return this.regoEngine.sourceHash(key);
      const policiesPath = path.join(this.moduleDataDir, classDataPath, 'policies.rego');
      this.validateModulePath(policiesPath);
      if (!fs.existsSync(policiesPath)) return NO_POLICY_HASH;
      return decodePolicySource(fs.readFileSync(policiesPath, 'utf8').trim()) ? undefined : NO_POLICY_HASH;
    } catch {
      return undefined;
    }
  }

  async getExposures(id: string, classId: string, token?: string): Promise<Exposure[]> {
    const exposures: Exposure[] = [];

    try {
      const result = await this.evaluatePolicy(classId, 'exposures', this.elementInput(id, classId));
      if (result === null) return exposures;

      exposures.push(...this.toExposures(result, classId));
    } catch (err: unknown) {
      this.logger.error('Error getting exposures', {
        moduleName: this.moduleName,
        instanceId: id,
        classId,
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }

    return exposures;
  }

  async getCountermeasures(id: string, classId: string, token?: string): Promise<Countermeasure[]> {
    const countermeasures: Countermeasure[] = [];

    try {
      const result = await this.evaluatePolicy(classId, 'countermeasures', this.elementInput(id, classId));
      if (result === null) return countermeasures;

      countermeasures.push(...result.filter((c: any) => c.name).map((c: any) => mapCountermeasureFinding(c)));
    } catch (err: unknown) {
      this.logger.error('Error getting countermeasures', {
        moduleName: this.moduleName,
        instanceId: id,
        classId,
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }

    return countermeasures;
  }

  /**
   * Evaluate the `held_exposures` rule of data class `classId` on one held item's input. A class whose policy has no
   * such rule, or that has no policy, gives `[]`; a class that is not one of this module's data classes is refused.
   * The policy receives exactly `HeldInput`'s keys, with the item's attributes stripped of platform-owned keys again
   * here, whatever the caller did. Never varies by caller: `token` is unused.
   */
  async getHeldExposures(input: HeldInput, classId: string, token?: string): Promise<Exposure[]> {
    try {
      const result = await this.evaluatePolicy(classId, 'held_exposures', async (classDataPath) => {
        if (!this.isOwnDataClass(classDataPath)) {
          throw new Error(`Class "${classId}" is not a data class of this module`);
        }
        return heldPolicyInput(input);
      });
      if (result === null) return [];
      return this.toExposures(result, classId);
    } catch (err: unknown) {
      this.logger.error('Error getting held exposures', {
        moduleName: this.moduleName,
        classId,
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  }
}
