import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ContributableClassType, REMOTE_MODULE_CALL_TIMEOUT_MS, withContributedContent } from '@dethernety/dt-module';
import { ModuleRegistryService } from '../module-management-services/module-registry.service';
import { AuthorizationService } from '../services/authorization.service';
import { MonitoringService } from '../services/monitoring.service';
import { TemplateCacheService } from '../services/template-cache.service';
import { safeErrorMessage } from '../../common/utils/safe-error-message';
import { 
  AuthorizationContext, 
  OperationContext 
} from '../interfaces/authorization.interface';
import {
  TemplateRequest,
  TemplateResponse,
  TemplateOperationResult,
  TemplateValidationResult,
  ModuleTemplateInfo,
} from '../interfaces/template-resolver.interface';
import { GqlConfig } from '../gql.config';

/** A remote module aborts its own call after REMOTE_MODULE_CALL_TIMEOUT_MS and answers with its read-only
 * fallback. The race below must outlast that call by this margin, or the caller gets an empty template instead. */
const REMOTE_CALL_MARGIN_MS = 5_000;

/** The resolver's own timer won the race: the module had not answered. */
class OperationTimeoutError extends Error {}

@Injectable()
export class TemplateResolverService {
  private readonly logger = new Logger(TemplateResolverService.name);
  private readonly config: GqlConfig;
  private readonly moduleHealthCache = new Map<string, ModuleTemplateInfo>();
  private readonly operationTimeout: number;

  constructor(
    @Inject('NEO4J_DRIVER') private readonly neo4jDriver: any,
    private readonly moduleRegistry: ModuleRegistryService,
    private readonly configService: ConfigService,
    private readonly authorizationService: AuthorizationService,
    private readonly monitoringService: MonitoringService,
    private readonly templateCache: TemplateCacheService,
  ) {
    this.config = this.configService.get<GqlConfig>('gql')!;
    // TEMPLATE_OPERATION_TIMEOUT_MS, never below what a remote module needs to answer with its fallback.
    this.operationTimeout = Math.max(
      this.config?.templateOperationTimeout ?? 30_000, // GqlConfig's default, for a config built without it
      REMOTE_MODULE_CALL_TIMEOUT_MS + REMOTE_CALL_MARGIN_MS,
    );

    this.logger.log('TemplateResolverService initialized', {
      operationTimeout: this.operationTimeout,
    });
  }

  /**
   * Validates template request parameters
   */
  private validateTemplateRequest(request: TemplateRequest): TemplateValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    if (!request.moduleName || typeof request.moduleName !== 'string') {
      errors.push('Module name is required and must be a string');
    }

    if (request.moduleName && request.moduleName.trim().length === 0) {
      errors.push('Module name cannot be empty');
    }

    if (request.moduleName && request.moduleName.length > 100) {
      errors.push('Module name too long (max 100 characters)');
    }

    if (request.id && typeof request.id !== 'string') {
      errors.push('ID must be a string if provided');
    }

    if (request.id && request.id.length > 200) {
      errors.push('ID too long (max 200 characters)');
    }

    // Validate module name format (basic)
    if (request.moduleName && !/^[a-zA-Z0-9_.-]+$/.test(request.moduleName)) {
      warnings.push('Module name contains special characters');
    }

    return {
      isValid: errors.length === 0,
      errors,
      warnings,
    };
  }

  /**
   * Races a module call against the operation timeout, and clears the timer however the race ends. The caller
   * makes the call before this runs, so a remote module's own timer is always armed before this one.
   */
  private async withTimeout<T>(call: Promise<T> | T, message: string): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        Promise.resolve(call),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new OperationTimeoutError(message)), this.operationTimeout);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * The module's template or guide text with the accepted contributed fields for its class type, merged after the
   * module answers and before caching. The text comes back with its exact bytes when nothing applies. A merge that
   * throws is logged and returns null: the caller serves the module's own text and does not cache it, so the failure
   * shows in the log on every request until it is fixed.
   */
  private withContributions(
    kind: 'template' | 'guide',
    content: string,
    moduleName: string,
    id: string,
    classType: ContributableClassType | undefined,
  ): string | null {
    if (!content) return content;
    try {
      return withContributedContent(kind, content, classType, this.moduleRegistry.getAttributeContributions());
    } catch (error) {
      this.logger.error('Failed to merge contributed attribute fields; serving the class unmerged', {
        moduleName,
        id,
        classType,
        kind,
        error: safeErrorMessage(error),
      });
      return null;
    }
  }

  /**
   * Checks module health and availability
   */
  private async checkModuleHealth(moduleName: string): Promise<ModuleTemplateInfo> {
    const cached = this.moduleHealthCache.get(moduleName);
    const now = new Date();

    // Return cached result if recent (5 minutes)
    if (cached && (now.getTime() - cached.lastChecked.getTime()) < 5 * 60 * 1000) {
      return cached;
    }

    const moduleInstance = this.moduleRegistry.getModuleByName(moduleName);
    const info: ModuleTemplateInfo = {
      moduleName,
      available: !!moduleInstance,
      hasTemplate: false,
      hasGuide: false,
      lastChecked: now,
    };

    if (moduleInstance) {
      try {
        // Check if module has template methods
        info.hasTemplate = typeof moduleInstance.getModuleTemplate === 'function';
        info.hasGuide = typeof moduleInstance.getClassGuide === 'function';
      } catch (error) {
        info.error = safeErrorMessage(error);
        info.available = false;
      }
    } else {
      info.error = 'Module not found';
    }

    this.moduleHealthCache.set(moduleName, info);
    return info;
  }

  /**
   * Gets template with comprehensive error handling and caching
   */
  async getModuleTemplate(
    moduleName: string, 
    context?: AuthorizationContext
  ): Promise<TemplateOperationResult> {
    const startTime = Date.now();
    const operationName = 'getModuleTemplate';

    try {
      // Input validation
      const request: TemplateRequest = { type: 'template', moduleName };
      const validation = this.validateTemplateRequest(request);
      
      if (!validation.isValid) {
        throw new Error(`Validation failed: ${validation.errors.join(', ')}`);
      }

      if (validation.warnings.length > 0) {
        this.logger.warn('Template request warnings', {
          moduleName,
          warnings: validation.warnings,
        });
      }

      // Authorization check (currently pass-through)
      if (context) {
        const authResult = await this.authorizationService.checkAuthorization(context, {
          operationType: 'query',
          operationName,
          resourceType: 'template',
          resourceId: moduleName,
        });

        if (!authResult.allowed) {
          throw new Error(`Authorization failed: ${authResult.reason}`);
        }
      }

      this.logger.debug('Fetching module template', { moduleName });

      // Check cache first
      const cached = this.templateCache.get('template', moduleName);
      if (cached) {
        const duration = Date.now() - startTime;
        this.monitoringService.recordOperation({
          operationName,
          duration,
          success: true,
          timestamp: new Date(),
          metadata: { moduleName, cached: true },
        });

        return {
          success: true,
          content: cached,
          cached: true,
          duration,
          source: 'cache',
        };
      }

      // Check module health
      const moduleInfo = await this.checkModuleHealth(moduleName);
      if (!moduleInfo.available) {
        throw new Error(moduleInfo.error || 'Module not available');
      }

      if (!moduleInfo.hasTemplate) {
        this.logger.warn('Module does not support templates', { moduleName });
        return {
          success: true,
          content: '',
          cached: false,
          duration: Date.now() - startTime,
          source: 'fallback',
        };
      }

      // Get module instance
      const moduleInstance = this.moduleRegistry.getModuleByName(moduleName);
      if (!moduleInstance) {
        throw new Error('Module instance not found');
      }

      // Fetch template with timeout
      const template = await this.withTimeout(moduleInstance.getModuleTemplate(), 'Template fetch timeout');

      const content = template || '';

      // Cache the result
      if (content) {
        this.templateCache.set('template', moduleName, content);
      }

      const duration = Date.now() - startTime;
      this.monitoringService.recordOperation({
        operationName,
        duration,
        success: true,
        timestamp: new Date(),
        metadata: { moduleName, cached: false, contentLength: content.length },
      });

      this.logger.debug('Module template fetched successfully', {
        moduleName,
        contentLength: content.length,
        duration,
      });

      return {
        success: true,
        content,
        cached: false,
        duration,
        source: 'module',
      };

    } catch (error) {
      const duration = Date.now() - startTime;
      const timedOut = error instanceof OperationTimeoutError;
      this.monitoringService.recordOperation({
        operationName,
        duration,
        success: false,
        timestamp: new Date(),
        metadata: { moduleName, error: error.message, timedOut },
      });

      this.logger.error('Failed to fetch module template', {
        moduleName,
        error: error.message,
        stack: error.stack,
        duration,
        timedOut,
      });

      return {
        success: false,
        content: '',
        cached: false,
        duration,
        source: 'fallback',
        error: safeErrorMessage(error),
      };
    }
  }

  /**
   * Legacy method for backward compatibility
   * Returns string as expected by current GraphQL resolvers
   */
  async getModuleTemplateLegacy(moduleName: string): Promise<string> {
    if (!moduleName) {
      return '';
    }

    const result = await this.getModuleTemplate(moduleName);
    return result.content;
  }

  /**
   * Gets class template with comprehensive error handling and caching
   */
  async getClassTemplate(
    id: string,
    module: any,
    context?: AuthorizationContext,
    token?: string,
    classType?: ContributableClassType,
  ): Promise<TemplateOperationResult> {
    const startTime = Date.now();
    const operationName = 'getClassTemplate';
    // Set once the module name has passed validation, so a failure can name the module.
    let validModuleName: string | undefined;

    try {
      // Validate module parameter
      if (!module || !Array.isArray(module) || module.length === 0) {
        throw new Error('Module parameter is required and must be a non-empty array');
      }

      const moduleData = module[0];
      if (!moduleData || !moduleData.name) {
        throw new Error('Module data must contain a name property');
      }

      const moduleName = moduleData.name;

      // Input validation
      const request: TemplateRequest = { type: 'template', moduleName, id };
      const validation = this.validateTemplateRequest(request);
      
      if (!validation.isValid) {
        throw new Error(`Validation failed: ${validation.errors.join(', ')}`);
      }
      validModuleName = moduleName;

      // Authorization check (currently pass-through)
      if (context) {
        const authResult = await this.authorizationService.checkAuthorization(context, {
          operationType: 'query',
          operationName,
          resourceType: 'classTemplate',
          resourceId: `${moduleName}:${id}`,
        });

        if (!authResult.allowed) {
          throw new Error(`Authorization failed: ${authResult.reason}`);
        }
      }

      this.logger.debug('Fetching class template', { moduleName, id });

      // A caller-variant module's template/guide may differ per caller, so it must
      // bypass the shared cache entirely. Absent predicate → false → today's caching.
      const callerVariant =
        this.moduleRegistry.getModuleByName(moduleName)?.isContentCallerVariant?.() === true;

      // Check cache first
      const cached = callerVariant ? null : this.templateCache.get('template', moduleName, id);
      if (cached) {
        const duration = Date.now() - startTime;
        this.monitoringService.recordOperation({
          operationName,
          duration,
          success: true,
          timestamp: new Date(),
          metadata: { moduleName, id, cached: true },
        });

        return {
          success: true,
          content: cached,
          cached: true,
          duration,
          source: 'cache',
        };
      }

      // Check module health
      const moduleInfo = await this.checkModuleHealth(moduleName);
      if (!moduleInfo.available) {
        throw new Error(moduleInfo.error || 'Module not available');
      }

      // Get module instance
      const moduleInstance = this.moduleRegistry.getModuleByName(moduleName);
      if (!moduleInstance) {
        throw new Error('Module instance not found');
      }

      if (typeof moduleInstance.getClassTemplate !== 'function') {
        this.logger.warn('Module does not support class templates', { moduleName });
        return {
          success: true,
          content: '',
          cached: false,
          duration: Date.now() - startTime,
          source: 'fallback',
        };
      }

      // Fetch template with timeout
      const template = await this.withTimeout(moduleInstance.getClassTemplate(id, token), 'Class template fetch timeout');

      const own = template || '';
      const merged = this.withContributions('template', own, moduleName, id, classType);
      const content = merged ?? own;

      // Cache the result (never for a caller-variant module, nor after a failed merge)
      if (content && !callerVariant && merged !== null) {
        this.templateCache.set('template', moduleName, content, id);
      }

      const duration = Date.now() - startTime;
      this.monitoringService.recordOperation({
        operationName,
        duration,
        success: true,
        timestamp: new Date(),
        metadata: { moduleName, id, cached: false, contentLength: content.length },
      });

      this.logger.debug('Class template fetched successfully', {
        moduleName,
        id,
        contentLength: content.length,
        duration,
      });

      return {
        success: true,
        content,
        cached: false,
        duration,
        source: 'module',
      };

    } catch (error) {
      const duration = Date.now() - startTime;
      const timedOut = error instanceof OperationTimeoutError;
      this.monitoringService.recordOperation({
        operationName,
        duration,
        success: false,
        timestamp: new Date(),
        metadata: { moduleName: validModuleName, id, error: error.message, timedOut },
      });

      this.logger.error('Failed to fetch class template', {
        moduleName: validModuleName,
        id,
        error: error.message,
        stack: error.stack,
        duration,
        timedOut,
      });

      return {
        success: false,
        content: '',
        cached: false,
        duration,
        source: 'fallback',
        error: safeErrorMessage(error),
      };
    }
  }

  /**
   * Legacy method for backward compatibility
   */
  async getClassTemplateLegacy(
    id: string,
    module: any,
    token?: string,
    classType?: ContributableClassType,
  ): Promise<string> {
    if (!id || !module) {
      return '';
    }

    const result = await this.getClassTemplate(id, module, undefined, token, classType);
    return result.content;
  }

  /**
   * Gets class guide with comprehensive error handling and caching
   */
  async getClassGuide(
    id: string,
    module: any,
    context?: AuthorizationContext,
    token?: string,
    classType?: ContributableClassType,
  ): Promise<TemplateOperationResult> {
    const startTime = Date.now();
    const operationName = 'getClassGuide';
    // Set once the module name has passed validation, so a failure can name the module.
    let validModuleName: string | undefined;

    try {
      // Validate module parameter
      if (!module || !Array.isArray(module) || module.length === 0) {
        throw new Error('Module parameter is required and must be a non-empty array');
      }

      const moduleData = module[0];
      if (!moduleData || !moduleData.name) {
        throw new Error('Module data must contain a name property');
      }

      const moduleName = moduleData.name;

      // Input validation
      const request: TemplateRequest = { type: 'guide', moduleName, id };
      const validation = this.validateTemplateRequest(request);
      
      if (!validation.isValid) {
        throw new Error(`Validation failed: ${validation.errors.join(', ')}`);
      }
      validModuleName = moduleName;

      // Authorization check (currently pass-through)
      if (context) {
        const authResult = await this.authorizationService.checkAuthorization(context, {
          operationType: 'query',
          operationName,
          resourceType: 'classGuide',
          resourceId: `${moduleName}:${id}`,
        });

        if (!authResult.allowed) {
          throw new Error(`Authorization failed: ${authResult.reason}`);
        }
      }

      this.logger.debug('Fetching class guide', { moduleName, id });

      // A caller-variant module's template/guide may differ per caller, so it must
      // bypass the shared cache entirely. Absent predicate → false → today's caching.
      const callerVariant =
        this.moduleRegistry.getModuleByName(moduleName)?.isContentCallerVariant?.() === true;

      // Check cache first
      const cached = callerVariant ? null : this.templateCache.get('guide', moduleName, id);
      if (cached) {
        const duration = Date.now() - startTime;
        this.monitoringService.recordOperation({
          operationName,
          duration,
          success: true,
          timestamp: new Date(),
          metadata: { moduleName, id, cached: true },
        });

        return {
          success: true,
          content: cached,
          cached: true,
          duration,
          source: 'cache',
        };
      }

      // Check module health
      const moduleInfo = await this.checkModuleHealth(moduleName);
      if (!moduleInfo.available) {
        throw new Error(moduleInfo.error || 'Module not available');
      }

      if (!moduleInfo.hasGuide) {
        this.logger.warn('Module does not support guides', { moduleName });
        return {
          success: true,
          content: '',
          cached: false,
          duration: Date.now() - startTime,
          source: 'fallback',
        };
      }

      // Get module instance
      const moduleInstance = this.moduleRegistry.getModuleByName(moduleName);
      if (!moduleInstance) {
        throw new Error('Module instance not found');
      }

      if (typeof moduleInstance.getClassGuide !== 'function') {
        this.logger.warn('Module does not support class guides', { moduleName });
        return {
          success: true,
          content: '',
          cached: false,
          duration: Date.now() - startTime,
          source: 'fallback',
        };
      }

      // Fetch guide with timeout
      const guide = await this.withTimeout(moduleInstance.getClassGuide(id, token), 'Class guide fetch timeout');

      const own = guide || '';
      const merged = this.withContributions('guide', own, moduleName, id, classType);
      const content = merged ?? own;

      // Cache the result (never for a caller-variant module, nor after a failed merge)
      if (content && !callerVariant && merged !== null) {
        this.templateCache.set('guide', moduleName, content, id);
      }

      const duration = Date.now() - startTime;
      this.monitoringService.recordOperation({
        operationName,
        duration,
        success: true,
        timestamp: new Date(),
        metadata: { moduleName, id, cached: false, contentLength: content.length },
      });

      this.logger.debug('Class guide fetched successfully', {
        moduleName,
        id,
        contentLength: content.length,
        duration,
      });

      return {
        success: true,
        content,
        cached: false,
        duration,
        source: 'module',
      };

    } catch (error) {
      const duration = Date.now() - startTime;
      const timedOut = error instanceof OperationTimeoutError;
      this.monitoringService.recordOperation({
        operationName,
        duration,
        success: false,
        timestamp: new Date(),
        metadata: { moduleName: validModuleName, id, error: error.message, timedOut },
      });

      this.logger.error('Failed to fetch class guide', {
        moduleName: validModuleName,
        id,
        error: error.message,
        stack: error.stack,
        duration,
        timedOut,
      });

      return {
        success: false,
        content: '',
        cached: false,
        duration,
        source: 'fallback',
        error: safeErrorMessage(error),
      };
    }
  }

  /**
   * Legacy method for backward compatibility
   */
  async getClassGuideLegacy(
    id: string,
    module: any,
    token?: string,
    classType?: ContributableClassType,
  ): Promise<string> {
    if (!id || !module) {
      return '';
    }

    const result = await this.getClassGuide(id, module, undefined, token, classType);
    return result.content;
  }

  /**
   * Gets service statistics for monitoring
   */
  getStatistics() {
    return this.monitoringService.getStatistics();
  }

  /**
   * Gets template cache statistics
   */
  getCacheStatistics() {
    return this.templateCache.getStatistics();
  }

  /**
   * Invalidates cache for a specific module
   */
  invalidateModuleCache(moduleName: string): void {
    this.templateCache.invalidateModule(moduleName);
    this.moduleHealthCache.delete(moduleName);
    
    this.logger.log('Module cache invalidated', { moduleName });
  }

  /**
   * Gets service health status
   */
  getHealthStatus() {
    const monitoringHealth = this.monitoringService.getHealthStatus();
    const cacheHealth = this.templateCache.getHealthStatus();

    return {
      healthy: monitoringHealth.healthy && cacheHealth.healthy,
      monitoring: monitoringHealth,
      cache: cacheHealth,
      moduleHealth: Array.from(this.moduleHealthCache.values()),
    };
  }

  getResolvers() {
    return {
      Module: {
        template: async ({ name }: { name: string }, _args: unknown, context?: any) => {
          // Extract authorization context
          const authContext = this.authorizationService.extractAuthContext(context);
          
          this.logger.debug('Module template resolver called', { 
            name, 
            userId: authContext.user?.id 
          });

          return await this.getModuleTemplateLegacy(name);
        },
      },
      ComponentClass: {
        template: async ({ id, module }: { id: string; module: any[] }, _args: unknown, context?: any) => {
          const authContext = this.authorizationService.extractAuthContext(context);
          
          this.logger.debug('ComponentClass template resolver called', { 
            id, 
            moduleName: module?.[0]?.name,
            userId: authContext.user?.id 
          });

          return await this.getClassTemplateLegacy(id, module, authContext.token, 'component');
        },
        guide: async ({ id, module }: { id: string; module: any[] }, _args: unknown, context?: any) => {
          const authContext = this.authorizationService.extractAuthContext(context);
          
          this.logger.debug('ComponentClass guide resolver called', { 
            id, 
            moduleName: module?.[0]?.name,
            userId: authContext.user?.id 
          });

          return await this.getClassGuideLegacy(id, module, authContext.token, 'component');
        },
      },
      DataFlowClass: {
        template: async ({ id, module }: { id: string; module: any[] }, _args: unknown, context?: any) => {
          const authContext = this.authorizationService.extractAuthContext(context);
          return await this.getClassTemplateLegacy(id, module, authContext.token, 'dataFlow');
        },
        guide: async ({ id, module }: { id: string; module: any[] }, _args: unknown, context?: any) => {
          const authContext = this.authorizationService.extractAuthContext(context);
          return await this.getClassGuideLegacy(id, module, authContext.token, 'dataFlow');
        },
      },
      SecurityBoundaryClass: {
        template: async ({ id, module }: { id: string; module: any[] }, _args: unknown, context?: any) => {
          const authContext = this.authorizationService.extractAuthContext(context);
          return await this.getClassTemplateLegacy(id, module, authContext.token, 'securityBoundary');
        },
        guide: async ({ id, module }: { id: string; module: any[] }, _args: unknown, context?: any) => {
          const authContext = this.authorizationService.extractAuthContext(context);
          return await this.getClassGuideLegacy(id, module, authContext.token, 'securityBoundary');
        },
      },
      ControlClass: {
        template: async ({ id, module }: { id: string; module: any[] }, _args: unknown, context?: any) => {
          const authContext = this.authorizationService.extractAuthContext(context);
          return await this.getClassTemplateLegacy(id, module, authContext.token, 'control');
        },
        guide: async ({ id, module }: { id: string; module: any[] }, _args: unknown, context?: any) => {
          const authContext = this.authorizationService.extractAuthContext(context);
          return await this.getClassGuideLegacy(id, module, authContext.token, 'control');
        },
      },
      DataClass: {
        template: async ({ id, module }: { id: string; module: any[] }, _args: unknown, context?: any) => {
          const authContext = this.authorizationService.extractAuthContext(context);
          return await this.getClassTemplateLegacy(id, module, authContext.token, 'data');
        },
        guide: async ({ id, module }: { id: string; module: any[] }, _args: unknown, context?: any) => {
          const authContext = this.authorizationService.extractAuthContext(context);
          return await this.getClassGuideLegacy(id, module, authContext.token, 'data');
        },
      },
      // Issue classes are not offered contributed fields: no class type, so the merge adds none and only removes what
      // the class itself declares or binds under the contributed prefix.
      IssueClass: {
        template: async ({ id, module }: { id: string; module: any[] }, _args: unknown, context?: any) => {
          const authContext = this.authorizationService.extractAuthContext(context);
          return await this.getClassTemplateLegacy(id, module, authContext.token);
        },
      },
    };
  }
}
