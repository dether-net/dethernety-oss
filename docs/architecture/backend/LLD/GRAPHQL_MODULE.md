# GraphQL Module Documentation

## Overview

The GraphQL module (`GqlModule`) provides a GraphQL API layer for the Dethernety application. It combines Neo4j's auto-generated GraphQL capabilities with custom business logic resolvers, error handling, security features, and monitoring capabilities.

## Architecture

The GraphQL module follows a layered architecture with clear separation of concerns. For an architecture overview with diagrams and detailed component interactions, see [ARCHITECTURE.md](./ARCHITECTURE.md).

### Directory Structure
```
src/gql/
├── gql.module.ts              # Main GraphQL module
├── gql.config.ts              # Configuration management
├── custom-resolver.module.ts   # Custom resolver providers
├── resolvers.constants.ts      # Constants for DI
├── interfaces/
│   └── resolver.interface.ts   # TypeScript interfaces
├── services/
│   └── schema.service.ts       # Schema management service
├── health/
│   └── gql-health.service.ts   # Health monitoring service
├── resolver-services/          # Custom resolver implementations
│   ├── template-resolver.service.ts
│   ├── module-management-resolver.service.ts
│   ├── analysis-resolver.service.ts
│   ├── issue-service-resolver.service.ts
│   └── set-instantiation-attributes.service.ts
├── README.md                   # Main documentation (this file)
├── ARCHITECTURE.md             # Detailed architecture overview
├── API_REFERENCE.md            # Complete API documentation
└── EXAMPLES.md                 # Implementation examples
```

## Core Components

### 1. GqlModule (`gql.module.ts`)

The main NestJS module that orchestrates the GraphQL setup.

#### Key Features
- **Neo4j Integration**: Automatic CRUD operations from GraphQL schema
- **Custom Resolvers**: Business logic resolvers for specialized functionality
- **Security**: Query depth/complexity limiting, relationship-filter limits (including the refusal of `single` on interface/union relationships), error sanitization
- **Authentication**: OIDC JWT integration
- **Real-time**: GraphQL subscriptions support
- **Environment-based Configuration**: Different settings per environment

#### Configuration
```typescript
// Environment variables
NODE_ENV=production                    // Enables production security
NEO4J_URI=bolt://localhost:7687       // Neo4j connection
NEO4J_USERNAME=neo4j                  // Database username
NEO4J_PASSWORD=password               // Database password
OIDC_JWKS_URI=https://auth/.../jwks   // JWT validation endpoint
GQL_QUERY_DEPTH_LIMIT=10              // Max query nesting depth
GQL_QUERY_COMPLEXITY_LIMIT=1000       // Max query complexity score
```

#### Module Structure
```typescript
@Module({
  imports: [
    ConfigModule.forFeature(gqlConfig),    // Configuration
    DatabaseModule,                        // Neo4j connection
    CustomResolverModule,                  // Custom resolvers
    GraphQLModule.forRootAsync({          // Apollo GraphQL
      // Schema creation with error handling
      // Security validation rules
      // Context management
      // Error formatting
    })
  ]
})
```

### 2. Configuration Service (`gql.config.ts`)

Centralized configuration management with validation.

#### Configuration Class
```typescript
export class GqlConfig {
  schemaPath: string;           // Path to GraphQL schema file
  playground: boolean;          // GraphQL Playground (dev only)
  introspection: boolean;       // Schema introspection (dev only)
  oidcJwksUri?: string;        // JWT validation endpoint
  queryDepthLimit: number;      // Max query depth (security)
  queryComplexityLimit: number; // Max query complexity (security)
  enableSubscriptions: boolean; // WebSocket subscriptions
}
```

#### Features
- **Environment-based**: Automatic dev/production settings
- **Validation**: Runtime configuration validation
- **Type Safety**: Full TypeScript support
- **Defaults**: Sensible fallback values

### 3. Schema Service (`services/schema.service.ts`)

Manages GraphQL schema creation, validation, and resolver integration.

#### Core Methods

##### `buildSchemaWithResolvers(customResolvers: ResolverMap): Promise<any>`
Creates the complete GraphQL schema with custom resolvers.

```typescript
// Usage
const customResolvers = schemaService.mergeResolvers(resolverServices);
const schema = await schemaService.buildSchemaWithResolvers(customResolvers);
```

**Features:**
- Loads GraphQL schema from file
- Validates Neo4j connection
- Integrates custom resolvers
- Handles authentication setup
- Registers `@populatedBy` callbacks via the `features.populatedBy.callbacks` map. The two callbacks `populateAuthoredByOnCreate` and `stampCreatedByUserOnCreate` (defined in [`src/gql/populated-by/authored-by.ts`](../../../../apps/dt-ws/src/gql/populated-by/authored-by.ts)) stamp `authoredBy` and `createdBy` on Exposure / Countermeasure CREATE mutations from the GraphQL context's JWT claims. Both fields are also annotated with `@settable(onUpdate: false)` in [`schema.graphql`](../../../../apps/dt-ws/schema/schema.graphql) so they are excluded from auto-generated UPDATE input types — sealing the provenance fields against client mutation through either the CREATE-path callback override or the UPDATE-path input shape.
- Error handling with structured logging

##### `mergeResolvers(resolverServices: ResolverService[]): ResolverMap`
Combines multiple resolver services into a single resolver map.

```typescript
// Resolver structure
{
  TypeName: {
    fieldName: resolverFunction,
    anotherField: anotherResolver
  }
}
```

**Features:**
- Conflict detection and warnings
- Service-level error isolation
- Type-safe resolver mapping

##### `validateSchema(): Promise<boolean>`
Validates the GraphQL schema without building it.

**Use Cases:**
- Health checks
- Startup validation
- Configuration testing

#### Error Handling
- **Schema File Errors**: Missing files, empty files, permission issues
- **Neo4j Errors**: Connection failures, authentication issues
- **Resolver Errors**: Service failures, conflicts, invalid resolvers
- **Build Errors**: Schema compilation, validation failures

### 4. Health Service (`health/gql-health.service.ts`)

Provides health monitoring for the GraphQL system.

#### Health Status Interface
```typescript
interface HealthStatus {
  status: 'healthy' | 'unhealthy' | 'degraded';
  timestamp: string;
  details: {
    neo4j: 'connected' | 'disconnected' | 'error';
    schema: 'valid' | 'invalid' | 'error';
    services: string[];
  };
  errors?: string[];
}
```

#### Key Methods

##### `getHealthStatus(): Promise<HealthStatus>`
Health check including:
- Neo4j connectivity test
- Schema validation
- Service availability
- Error aggregation

##### `isHealthy(): Promise<boolean>`
Simple boolean health check for load balancers.

#### Monitoring Features
- **Neo4j Connection**: Database connectivity and query execution
- **Schema Validation**: GraphQL schema compilation and structure
- **Error Tracking**: Detailed error messages and stack traces
- **Timestamp Tracking**: Health check timing information

### 5. Type Definitions (`interfaces/resolver.interface.ts`)

TypeScript interfaces for type-safe resolver development.

#### Core Interfaces

##### `ResolverService`
Interface for custom resolver service implementations.
```typescript
interface ResolverService {
  getResolvers(): ResolverMap;
}
```

##### `ResolverMap`
Structure for organizing GraphQL resolvers.
```typescript
interface ResolverMap {
  [typeName: string]: {
    [fieldName: string]: ResolverFunction;
  };
}
```

##### `GraphQLContext`
Context object passed to all resolvers.
```typescript
interface GraphQLContext {
  token?: string;    // JWT token from Authorization header
  driver: any;       // Neo4j driver instance
  user?: any;        // Decoded user information
}
```

##### `ResolverFunction`
Type definition for resolver functions.
```typescript
interface ResolverFunction {
  (parent: any, args: any, context: GraphQLContext, info: any): any;
}
```

## Security Features

### Production Security
- **Playground Disabled**: GraphQL Playground automatically disabled in production
- **Introspection Disabled**: Schema introspection disabled in production
- **Error Sanitization**: Internal errors hidden from clients
- **Query Limiting**: Depth and complexity limits prevent DoS attacks
- **Relationship-Filter Limits**: A `single` filter on an interface or union relationship is refused, a request's filters are held to a budget, and its arguments to caps on input objects, relationship operands and scalar size (see [Query Protection](#query-protection))

### Authentication
- **OIDC Integration**: JWT token validation via JWKS endpoint
- **Context Propagation**: User information available in all resolvers
- **Token Extraction**: Automatic Bearer token parsing

### JwtAuthGuard integration in the context factory

Apollo handles `POST /graphql` directly — **Nest's `@UseGuards(JwtAuthGuard)` chain never runs for GraphQL HTTP requests**. To make `ctx.user` available to resolver-side gates like `requireAdmin(ctx)`, the Apollo context factory inside [`gql.module.ts`](../../../../apps/dt-ws/src/gql/gql.module.ts) instantiates `JwtAuthGuard` inline and calls its `decodeUserFromAuthHeader()` method on every request:

```typescript
useFactory: async (configService, ...) => {
  // GraphQLModule.forRootAsync has its own DI scope, and exposing the
  // guard via that scope would mean wrapping it in a module just for
  // that purpose. The guard's only constructor dep is ConfigService —
  // inline construction is cheaper than the extra module.
  const jwtAuthGuard = new JwtAuthGuard(configService)
  // ...
  return {
    context: async ({ req, connection }) => {
      // WebSocket subscription path
      if (connection) {
        const user = await jwtAuthGuard.decodeUserFromAuthHeader(
          connection.context?.Authorization
        )
        return { /* ..., */ user }
      }
      // HTTP path (query / mutation / SSE subscription)
      if (req) {
        const user = await jwtAuthGuard.decodeUserFromAuthHeader(
          req.headers?.authorization
        )
        return { /* ..., */ user }
      }
    },
  }
}
```

**`decodeUserFromAuthHeader` is the non-throwing variant of `canActivate`**, defined in [`jwt-auth.guard.ts`](../../../../apps/dt-ws/src/common/guards/jwt-auth.guard.ts). It mirrors `canActivate`'s environment branching:

| Environment | Behaviour |
|-------------|-----------|
| `NODE_ENV=production` with OIDC configured | Full JWKS signature validation via `validateToken()` — returns the JWT payload on success, `undefined` on any failure (resolver-side gates handle the rejection) |
| `NODE_ENV !== production` AND no `OIDC_JWKS_URI` | Returns a **dev mock user with `roles: ['admin']`** so local / single-user deployments can exercise admin-gated operations without an IdP |
| Token missing or decode fails | Returns `undefined` — `ctx.user` is unset; `requireAdmin(ctx)` throws `ForbiddenException` |

The dev-mock admin behaviour is intentional: it lets `pnpm dev` exercise the entire admin surface (including [`ClassIdentityResolverService`](./CUSTOM_RESOLVER_SERVICES_DOCUMENTATION.md#6-classidentityresolverservice)) without standing up an IdP. Production paths flow through the full JWT validation branch and never touch the mock.

### Query Protection
```typescript
// Depth limiting (prevents deeply nested queries)
query {
  user {
    posts {
      comments {
        replies {  // <- Depth limit prevents excessive nesting
          // ...
        }
      }
    }
  }
}

// Complexity limiting (prevents expensive operations)
// Each field has a complexity score, total must be under limit

// Relationship-filter limits: `single` on an interface or union relationship (refused)
query {
  analyses(where: { element: { single: { id: { eq: "..." } } } }) {  // <- refused: use `some`
    id
  }
}
```

All the guards live in [`query-guards.ts`](../../../../apps/dt-ws/src/gql/utils/query-guards.ts), and every transport calls the same implementations:

| Transport | Depth rules | Relationship-filter limits and complexity limit |
|-----------|-------------|-------------------------------------------------|
| `/graphql` (Apollo, HTTP) | `validationRules` (`buildValidationRules`) | `didResolveOperation` hook of `buildApolloQueryGuardPlugin` |
| `/graphql/stream` (graphql-sse) | `validate` (`buildGuardedValidate`) | the controller's `onSubscribe` |
| graphql-ws WebSocket (only with `SUBSCRIPTION_TRANSPORT=ws`) | `buildGraphqlWsOnSubscribe` | `buildGraphqlWsOnSubscribe` |

The relationship-filter limits and the complexity limit need the request's variables, which validation does not have, so they run after parsing. graphql-ws carries queries and mutations as well as subscriptions, so its `onSubscribe` runs all three guards for every operation and answers a refusal with GraphQL errors, without running anything.

`assertRelationshipFiltersWithinLimits` walks the operation the request runs, selected by `operationName` as execution selects it, with only the variables that operation declares. A request that selects no single operation is refused with `BAD_USER_INPUT` and HTTP status 400. The walk expands fragments where they are spread, reads each argument once however often its fragment is spread, applies each variable's default as execution applies it, and refuses the request at the first limit it breaks. The limits bound how much Cypher a request's arguments make `@neo4j/graphql` write, which dt-ws translates on its event loop, and how much of it the database has to plan. They are `RELATIONSHIP_FILTER_LIMITS`:

| Limit | Value | What it counts |
|-------|-------|----------------|
| `maxBudget` | 300 | Each relationship or connection filter quantifier (`some`, `all`, `none`, `single`, or a deprecated `_SOME` … `_SINGLE` form) costs the number of types it can match: the member types of an interface or union (28 on `Element`), else 1. `all` costs twice that. An aggregate filter costs what a `some` on the same relationship does; a filter on a `@cypher` field costs 2 (`CYPHER_FILTER_COST`), or 10 when the field's statement walks a variable-length path. A condition on a stored property, `in` lists included, costs nothing. The largest any platform client sends is 58 |
| `maxFilterObjects` | 1000 | Input objects in the request's `where` arguments. The largest any platform client sends is 42 |
| `maxInputObjects` | 2500 | Input objects in all of the request's arguments. A platform client's request grows only with links that carry a justification, which are operands of their own (about 5 objects each): dt-core's countermeasure create reaches the limit at 495 technique links |
| `maxRelationshipOperands` | 640 | Items of a connect, disconnect, create, update or delete under a relationship in mutation inputs, each counted once per type its target can be (28 on `Element`). A platform client's operands grow only with the same justified links, one each |
| `maxScalarSize` | 4,000,000 | Characters of the request's scalar values: a string its length, any other scalar one, a list or JSON value its entries summed. A value counts once for every place it is used, as `@neo4j/graphql` writes a value into a Cypher parameter of its own each time a variable is referenced |
| `maxInputDepth` | 64 | Nesting depth of any input value. The deepest any platform client sends is 9 |
| `maxSelections` | 10,000 | Selections the walk visits once fragments are expanded, which bounds the check's own cost |

A `single` filter, or a deprecated `<field>_SINGLE` / `<field>Connection_SINGLE` field, on a relationship whose target is an interface or union is refused outright, whatever the budget. `@neo4j/graphql` renders it as a XOR of one predicate per member type, and Neo4j's planner rewrites a XOR chain into a form that grows exponentially with its length: on `Element` one request exhausts the database's heap during planning, and the database answers nothing until a restart. `some`, `all` and `none` render as an OR or an AND, which stays linear, and are allowed within the budget. Every count but the depth and the selections is weighted by how often the library renders the input: everything under a filter or an operand on an interface or union counts once per member type (28 times on `Element`), and under `all` twice that. The `@cypher` fields are not visible on the executable schema, which keeps no directives, so `SchemaService` calls `registerCypherFields(schema, typeDefs)` when it composes the schema, and the walk reads the field list from there. The checks run on both engines, whatever the complexity limit. A literal that does not coerce to its argument's type, a variable that holds something other than an object where an input object is expected, and a field the input type does not define are refused with `BAD_USER_INPUT` and HTTP status 400, as coercion refuses them; a null entry in a list of input objects counts as one input object.

A refusal, from these limits or from the complexity limit (`assertComplexityWithinLimit`), is a `GraphQLError` with `extensions.code: BAD_USER_INPUT`, answered on `/graphql` with HTTP status 400. Its message names the limit, or the path of the refused filter and says to use `some`. In production, `formatError` replaces the message with "Internal server error" and keeps `BAD_USER_INPUT`, since `maskedErrorCode` keeps any explicit code other than `INTERNAL_SERVER_ERROR`. The SSE controller answers a refusal with a 400 whose body carries the message.

## Error Handling

### Schema-Level Errors
- **File Not Found**: Clear error when schema file is missing
- **Empty Schema**: Validation for empty or invalid schema files
- **Parse Errors**: GraphQL syntax error reporting

### Runtime Errors
- **Neo4j Failures**: Database connection and query errors
- **Resolver Errors**: Custom resolver exception handling
- **Authentication Errors**: JWT validation and OIDC failures

### Error Formatting
```typescript
// Development - Full error details
{
  message: "Detailed error message",
  extensions: {
    code: "SPECIFIC_ERROR_CODE",
    stackTrace: "...",
    // ... additional debug info
  }
}

// Production - Sanitized errors
{
  message: "Internal server error",
  extensions: {
    code: "INTERNAL_ERROR"   // or the error's own code — see below
  }
}
```

In production the code is the only field a client gets, so it is classified rather than copied: `maskedErrorCode()` in `src/gql/utils/masked-error-code.ts`, used by both `formatError` here and by the SSE transport's `sse-error-masking.ts`. An error that carries its own code keeps it (`UNAUTHENTICATED`, `MODULE_RESOLVER_TIMEOUT`, a crash's `INTERNAL_SERVER_ERROR`, …). The `@neo4j/graphql` library's own refusals carry none — the schema-level `@authentication` check throws a bare `Unauthenticated`, and the Cypher-level path re-throws `Neo4jGraphQLAuthenticationError` / `Neo4jGraphQLForbiddenError` — so they are recognised by shape and answered `UNAUTHENTICATED` / `FORBIDDEN`. Before this, a deployment refusing a validated-but-unlisted caller (`DEPLOYMENT_ALLOWLIST`) was masked to `INTERNAL_SERVER_ERROR`, indistinguishable from a crash. No oracle is opened: a missing, invalid, expired and unlisted credential all get the same code. An error with no code at all falls back to `INTERNAL_ERROR`.

## Logging

### Structured Logging
All services use NestJS Logger with structured data:

```typescript
logger.log('GraphQL module initialized successfully', {
  playground: config.playground,
  introspection: config.introspection,
  subscriptions: config.enableSubscriptions,
  queryLimits: {
    depth: config.queryDepthLimit,
    complexity: config.queryComplexityLimit,
  },
});
```

### Log Levels
- **LOG**: Normal operations, initialization, success states
- **WARN**: Configuration issues, resolver conflicts, non-critical errors
- **ERROR**: Failed operations, connection issues, critical errors
- **DEBUG**: Detailed operation information (subscriptions, context creation)

## Performance Considerations

### Schema Caching
- Schema is built once and cached in memory
- Rebuilds only on application restart
- Validation separate from schema building

### Connection Management
- Neo4j driver connection pooling
- Session management for health checks
- Proper connection cleanup

### Resolver Efficiency
- Service-level error isolation
- Conflict detection without failure
- Lazy schema building

## Development vs Production

| Feature | Development | Production |
|---------|-------------|------------|
| GraphQL Playground | Enabled | Disabled |
| Schema Introspection | Enabled | Disabled |
| Error Details | Full Stack Traces | Sanitized |
| Query Limits | Relaxed | Strict |
| Logging Level | Debug | Info |

## Best Practices

### Configuration
1. **Use Environment Variables**: Never hardcode sensitive values
2. **Validate Configuration**: Fail fast on invalid config
3. **Environment-Specific Defaults**: Different settings per environment

### Error Handling
1. **Fallback Behavior**: Continue operation when possible
2. **Detailed Logging**: Log errors with context for debugging
3. **User-Friendly Messages**: Don't expose internal details

### Security
1. **Query Limits**: Always set depth and complexity limits
2. **Authentication**: Validate JWTs properly
3. **Error Sanitization**: Hide internal errors in production

### Monitoring
1. **Health Checks**: Implement health endpoints
2. **Metrics**: Track query performance and error rates
3. **Alerting**: Set up alerts for critical failures

## Troubleshooting

### Common Issues

#### "Custom resolver for X has not been provided"
**Cause**: Resolvers not passed to Neo4j GraphQL schema
**Solution**: Ensure `buildSchemaWithResolvers()` is called with merged resolvers

#### "Schema file not found"
**Cause**: Incorrect schema path or missing file
**Solution**: Verify `GQL_SCHEMA_PATH` environment variable and file existence

#### "Neo4j connection failed"
**Cause**: Database connection issues
**Solution**: Check `NEO4J_URI`, credentials, and network connectivity

#### "UnknownDependenciesException"
**Cause**: Circular dependencies in NestJS modules
**Solution**: Ensure proper module imports and provider registration

### Debugging Tips
1. **Enable Debug Logging**: Set log level to debug for detailed information
2. **Check Health Endpoint**: Use health service to diagnose issues
3. **Validate Configuration**: Ensure all required environment variables are set
4. **Test Schema Separately**: Use `validateSchema()` to isolate schema issues

## Migration Guide

### From Legacy Implementation
1. **Install Dependencies**: Add new security and validation packages
2. **Update Configuration**: Migrate to new config system
3. **Update Imports**: Use new service interfaces
4. **Test Resolvers**: Verify custom resolvers work with new system
5. **Configure Security**: Set production security settings

### Breaking Changes
- Global variables removed (`generatedSchema`, `neo4jDriver`)
- Schema service now requires explicit resolver passing
- Configuration validation is now strict
- Error formatting changed in production mode

---

## Additional Documentation

### Core Documentation
- [Architecture Overview](./ARCHITECTURE.md) - Detailed architecture and component relationships
- [API Reference](./API_REFERENCE.md) - Complete API documentation with examples
- [Usage Examples](./EXAMPLES.md) - Practical usage examples and best practices

### Custom Resolver Services
- [Custom Resolver Services Documentation](./CUSTOM_RESOLVER_SERVICES_DOCUMENTATION.md) - Guide to all custom resolver services
- [Custom Resolver Services Quick Reference](./CUSTOM_RESOLVER_SERVICES_QUICK_REFERENCE.md) - Quick reference for developers
- [Custom Resolver API Reference](./CUSTOM_RESOLVER_API_REFERENCE.md) - Detailed API specifications and interfaces

### Service-Specific Documentation
- [Module Registry Service](./MODULE_REGISTRY_DOCUMENTATION.md) - External module loading and management
- [Module Management Service](./MODULE_MANAGEMENT_SERVICE.md) - Database operations and module lifecycle
- [Issue Service](./ISSUE_RESOLVER.md) - Issues: status, links, log, duplicates and deletes
- [Analysis Resolver](./ANALYSIS_RESOLVER.md) - AI analysis service documentation
- [Set Instantiation Attributes](./SET_INSTANTIATION_ATTRIBUTES.md) - Component attribute management

---

## Summary

The GraphQL module provides a GraphQL API with:

- **Performance**: LRU caching with TTL, query optimization, and modern Neo4j v5 patterns
- **Security**: OIDC authentication, query limiting, and input validation
- **Monitoring**: Health checks, metrics collection, and structured logging
- **Extensibility**: Custom resolver framework for business logic
- **Reliability**: Error handling, fallback behavior, and resource management

The module handles all GraphQL operations, both auto-generated CRUD from the Neo4j schema and custom business logic from the resolver services.
