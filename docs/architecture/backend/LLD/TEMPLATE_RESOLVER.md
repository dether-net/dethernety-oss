# TemplateResolverService

## Overview

The `TemplateResolverService` is a template fetching service with caching, monitoring, error handling, and shared service architecture.

- Structured logging with error context
- LRU caching with TTL
- Input validation for all parameters
- Performance monitoring and metrics
- Full type safety with typed interfaces
- Safe array handling with validation
- Authorization framework ready for future enhancement
- Graceful error handling with fallback mechanisms
- Timeout protection for all module calls
- Module health monitoring with caching

## Shared Services Architecture

Reusable services shared across all resolvers:

### AuthorizationService
```typescript
@Injectable()
export class AuthorizationService {
  // Future-ready authorization with pass-through for schema-level auth
  async checkAuthorization(context: AuthorizationContext, operation: OperationContext)
  validateContext(context: AuthorizationContext): boolean
  extractAuthContext(graphqlContext: any): AuthorizationContext
}
```

### MonitoringService
```typescript
@Injectable()
export class MonitoringService {
  // Metrics and monitoring
  recordOperation(metrics: OperationMetrics): void
  getStatistics(): ServiceStatistics
  getOperationStatistics(operationName: string)
  getHealthStatus()
}
```

### TemplateCacheService
```typescript
@Injectable()
export class TemplateCacheService {
  // LRU cache with TTL
  get(type: 'template' | 'guide', moduleName: string, id?: string): string | null
  set(type: 'template' | 'guide', moduleName: string, value: string, id?: string): void
  invalidateModule(moduleName: string): void
  getStatistics(): CacheStatistics
}
```

## Key Features

### Caching
```typescript
// LRU cache with 15-minute TTL
// Automatic cleanup every 5 minutes
// Per-module and per-template/guide caching
// Cache statistics and health monitoring

const cached = this.templateCache.get('template', moduleName, id);
if (cached) {
  return {
    success: true,
    content: cached,
    cached: true,
    source: 'cache',
  };
}
```

The resolver caches class templates and guides after it has merged the [contributed attribute fields](#contributed-attribute-fields) into what the module returned. For component and security-boundary classes, the module base implementations (`DtFileOpaModule`, `DtRemoteModule`) have already added the [platform-served operation fields](../../modules/DT_MODULE_INTERFACE.md#platform-served-operation-fields) at that point; the resolver does not touch them. A cached entry is a deterministic function of the class's own content and the accepted contributions. The contributions change only when a module is reloaded, and a reload clears the whole cache.

### Contributed attribute fields

Modules may add attribute fields to other modules' classes (see [DTModule interface → Contributed attribute fields](../../modules/DT_MODULE_INTERFACE.md#contributed-attribute-fields)). The resolver merges the fields the module registry accepted (`ModuleRegistryService.getAttributeContributions()`) into every class template and guide it serves, with dt-module's `withContributedContent`.

- **Class type.** `getClassTemplate` and `getClassGuide` take an optional `classType` as their last parameter, a `ContributableClassType` from `@dethernety/dt-module` (one of `CONTRIBUTABLE_CLASS_TYPES`). The field resolvers of `ComponentClass`, `DataFlowClass`, `SecurityBoundaryClass`, `ControlClass` and `DataClass` pass `component`, `dataFlow`, `securityBoundary`, `control` and `data`. `IssueClass.template` passes none, so an issue class gets no contributed fields; its own `dtx_` declarations are still removed. The module template (`Module.template`) is not merged.
- **Order.** The merge runs after the owning module answers and before the cache write, so a cache hit serves merged content. Contributed properties follow the class's own, and each contribution's category comes before the class's own categories (on a component or boundary class, before the operation category too), in prefix order.
- **Unchanged content.** Text the merge leaves unchanged, or that does not parse, is served and cached with its exact bytes.
- **A merge that throws** is logged as an error (`Failed to merge contributed attribute fields; serving the class unmerged`, with the module, class id, class type and kind). The resolver serves the module's own content and does not cache it, so the error is logged on every request until it is fixed.
- **Caller-variant modules.** A module whose `isContentCallerVariant()` returns `true` bypasses the cache, so its classes are merged on every call and never cached.
- **Reload.** When a module is reloaded, the registry collects its contributions again, validates the whole set again, and clears the whole template cache, because one module's fields appear in other modules' classes.

### Error Handling
```typescript
// Timeout protection for every template and guide call; the timer is cleared however the race ends
const template = await this.withTimeout(moduleInstance.getModuleTemplate(), 'Template fetch timeout');

// Graceful fallback mechanisms
if (!moduleInfo.hasTemplate) {
  return {
    success: true,
    content: '',
    source: 'fallback',
  };
}
```

### Module Health Monitoring
```typescript
// Cached health checks (5-minute TTL)
private async checkModuleHealth(moduleName: string): Promise<ModuleTemplateInfo> {
  const moduleInstance = this.moduleRegistry.getModuleByName(moduleName);
  const info: ModuleTemplateInfo = {
    moduleName,
    available: !!moduleInstance,
    hasTemplate: typeof moduleInstance?.getModuleTemplate === 'function',
    hasGuide: typeof moduleInstance?.getClassGuide === 'function',
    lastChecked: new Date(),
  };

  this.moduleHealthCache.set(moduleName, info);
  return info;
}
```

### Input Validation
```typescript
private validateTemplateRequest(request: TemplateRequest): TemplateValidationResult {
  const errors: string[] = [];

  if (!request.moduleName || typeof request.moduleName !== 'string') {
    errors.push('Module name is required and must be a string');
  }

  if (request.moduleName && !/^[a-zA-Z0-9_.-]+$/.test(request.moduleName)) {
    warnings.push('Module name contains special characters');
  }

  return { isValid: errors.length === 0, errors, warnings };
}
```

### Performance Monitoring
```typescript
// Operation timing and success rates
this.monitoringService.recordOperation({
  operationName: 'getModuleTemplate',
  duration,
  success: true,
  timestamp: new Date(),
  metadata: { moduleName, cached: false, contentLength: content.length },
});

// Slow operation detection
if (duration > 5000) {
  this.logger.warn('Slow operation detected', { operationName, duration });
}
```

### Authorization Framework
```typescript
// Ready for future enhancement, currently passes through
const authResult = await this.authorizationService.checkAuthorization(context, {
  operationType: 'query',
  operationName: 'getModuleTemplate',
  resourceType: 'template',
  resourceId: moduleName,
});
```

## Monitoring and Observability

### Service Statistics
```typescript
interface ServiceStatistics {
  operationCount: number;
  successCount: number;
  errorCount: number;
  averageResponseTime: number;
  lastOperationAt?: Date;
  operationsByName: Map<string, OperationStats>;
}
```

### Cache Statistics
```typescript
interface CacheStatistics {
  totalEntries: number;
  hitCount: number;
  missCount: number;
  hitRate: number;
  totalSize: number;
  oldestEntry?: Date;
  newestEntry?: Date;
}
```

### Health Monitoring
```typescript
getHealthStatus() {
  return {
    healthy: monitoringHealth.healthy && cacheHealth.healthy,
    monitoring: {
      successRate: 95.2,
      averageResponseTime: 145,
      totalOperations: 1247,
    },
    cache: {
      hitRate: 78.5,
      totalEntries: 156,
      cacheUtilization: 15.6,
    },
    moduleHealth: [
      { moduleName: 'aws-module', available: true, hasTemplate: true },
      // ...
    ],
  };
}
```

## API

### Method Signatures
```typescript
async getModuleTemplate(
  moduleName: string,
  context?: AuthorizationContext
): Promise<TemplateOperationResult>

// Legacy compatibility maintained
async getModuleTemplateLegacy(moduleName: string): Promise<string>

// Class templates and guides; classType selects the contributed fields merged in
async getClassTemplate(
  id: string,
  module: any,
  context?: AuthorizationContext,
  token?: string,
  classType?: ContributableClassType // 'component' | 'securityBoundary' | 'dataFlow' | 'data' | 'control'
): Promise<TemplateOperationResult>

async getClassGuide(
  id: string,
  module: any,
  context?: AuthorizationContext,
  token?: string,
  classType?: ContributableClassType
): Promise<TemplateOperationResult>
```

### Response Objects
```typescript
interface TemplateOperationResult {
  success: boolean;
  content: string;
  cached: boolean;
  duration: number;
  source: 'cache' | 'module' | 'fallback';
  error?: string;
}
```

### GraphQL Resolver Integration
```typescript
getResolvers() {
  return {
    Module: {
      template: async ({ name }: { name: string }, context?: any) => {
        const authContext = this.authorizationService.extractAuthContext(context);

        this.logger.debug('Module template resolver called', {
          name,
          userId: authContext.user?.id
        });

        return await this.getModuleTemplateLegacy(name);
      },
    },
    // ... all other resolvers with consistent logging and auth context
  };
}
```

## Performance Optimizations

### Caching
- **15-minute TTL** for templates and guides
- **LRU eviction** when cache reaches 1000 entries
- **Automatic cleanup** every 5 minutes
- **Per-module invalidation** when modules are updated
- **Full clear on a module reload**, as contributed fields cross modules (see [Contributed attribute fields](#contributed-attribute-fields))
- **No caching** for a caller-variant module, or after a contribution merge that threw

### Module Health Caching
- **5-minute TTL** for module health checks
- **Prevents repeated module availability checks**
- **Cached capability detection** (hasTemplate, hasGuide)

### Operation Timeouts
- **`TEMPLATE_OPERATION_TIMEOUT_MS`** (default 30 s; a value below 20 s is raised to 20 s) for each module template, class template and class guide call
- **Prevents hanging requests**
- **Graceful fallback** to empty content

### Efficient Monitoring
- **Minimal overhead** operation tracking
- **Aggregated statistics** by operation type
- **Automatic slow operation detection**
