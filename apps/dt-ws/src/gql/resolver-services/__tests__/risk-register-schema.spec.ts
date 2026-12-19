import * as fs from 'fs';
import * as path from 'path';
import { Logger } from '@nestjs/common';
import { Neo4jGraphQL } from '@neo4j/graphql';
import { GraphQLObjectType, GraphQLSchema, Kind, ObjectTypeDefinitionNode, graphql, parse, print } from 'graphql';
import { populateAuthoredByOnCreate, stampCreatedByUserOnCreate } from '../../populated-by/authored-by';
import { AuthorizationService } from '../../services/authorization.service';
import { RiskRegisterResolverService } from '../risk-register-resolver.service';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { stripAuthentication } = require('../../../../../../scripts/generate-noauth-schema.js');

/**
 * The register's fields on the production schema with OIDC configured, served by the real resolvers, and no database:
 * the library's version probe is answered by a stand-in transaction, and the resolvers' own driver records whether a
 * session was opened. Also: no generated mutation deletes a model.
 */

const SDL = fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'schema', 'schema.graphql'), 'utf8');
const JWKS = 'https://jwks.invalid/.well-known/jwks.json';
const versionProbe = { run: async () => ({ records: [['5.20.0', 'enterprise']] }) };

const FIELDS = {
  Query: { riskRegister: '(modelId: ID!): String', riskRegisterAll: '(modelIds: [ID!]): String' },
  Mutation: {
    riskRegisterCreate: '(modelId: ID!, input: JSON!): String',
    riskRegisterUpdate: '(riskId: ID!, expectedRev: Int!, input: JSON!): Boolean',
    riskRegisterLink: '(riskId: ID!, evidence: JSON!): Boolean',
    riskRegisterUnlink: '(riskId: ID!, evidenceKey: String!): Boolean',
    riskRegisterRelink: '(riskId: ID!, evidence: JSON!): Boolean',
    riskRegisterSetStatus: '(riskId: ID!, status: String!, expectedRev: Int!): Boolean',
    riskRegisterDelete: '(riskId: ID!, expectedRev: Int!): Boolean',
  },
} as const;

let schema: GraphQLSchema;
const driver = { session: jest.fn() };

beforeAll(async () => {
  const configService: any = { get: (key: string) => (key === 'gql' ? { oidcJwksUri: JWKS } : 'memgraph') };
  const loggers = [jest.spyOn(Logger.prototype, 'log'), jest.spyOn(Logger.prototype, 'warn')];
  loggers.forEach((spy) => spy.mockImplementation(() => undefined));
  const registry: any = { getRiskEvidenceJudge: () => null, getRiskOrigins: () => new Map() };
  const service = new RiskRegisterResolverService(driver, configService, new AuthorizationService(configService), registry);
  const warn = console.warn;
  console.warn = () => undefined;
  try {
    schema = await new Neo4jGraphQL({
      typeDefs: SDL,
      features: {
        authorization: { key: { url: JWKS } },
        populatedBy: { callbacks: { populateAuthoredByOnCreate, stampCreatedByUserOnCreate } },
      },
      resolvers: service.getResolvers(),
    }).getSchema();
  } finally {
    console.warn = warn;
  }
});

afterAll(() => jest.restoreAllMocks());

const run = (source: string) =>
  graphql({
    schema,
    source,
    contextValue: { executionContext: versionProbe, cypherQueryOptions: { addVersionPrefix: false } },
  });

/** A field's signature as SDL text: `(args): Type`. */
function signature(type: GraphQLObjectType, name: string): string {
  const field = type.getFields()[name];
  const args = field.args.map((a) => `${a.name}: ${String(a.type)}`).join(', ');
  return `(${args}): ${String(field.type)}`;
}

describe('the risk register on the authenticated schema', () => {
  it('has the nine fields with their signatures, each returning a scalar', () => {
    for (const [root, fields] of Object.entries(FIELDS)) {
      const type = root === 'Query' ? schema.getQueryType()! : schema.getMutationType()!;
      for (const [name, sig] of Object.entries(fields)) expect(`${name}${signature(type, name)}`).toBe(`${name}${sig}`);
    }
  });

  it('declares no AnalyzedRisk type, so nothing generated reaches the nodes', () => {
    expect(Object.keys(schema.getTypeMap()).filter((name) => /AnalyzedRisk/.test(name))).toEqual([]);
  });

  it.each([
    ['riskRegister', '{ riskRegister(modelId: "m1") }'],
    ['riskRegisterAll', '{ riskRegisterAll }'],
    ['riskRegisterAll with ids', '{ riskRegisterAll(modelIds: ["m1"]) }'],
    ['riskRegisterCreate', 'mutation { riskRegisterCreate(modelId: "m1", input: {}) }'],
    ['riskRegisterUpdate', 'mutation { riskRegisterUpdate(riskId: "r1", expectedRev: 0, input: {}) }'],
    ['riskRegisterLink', 'mutation { riskRegisterLink(riskId: "r1", evidence: {}) }'],
    ['riskRegisterUnlink', 'mutation { riskRegisterUnlink(riskId: "r1", evidenceKey: "ex:1") }'],
    ['riskRegisterRelink', 'mutation { riskRegisterRelink(riskId: "r1", evidence: {}) }'],
    ['riskRegisterSetStatus', 'mutation { riskRegisterSetStatus(riskId: "r1", status: "open", expectedRev: 0) }'],
    ['riskRegisterDelete', 'mutation { riskRegisterDelete(riskId: "r1", expectedRev: 0) }'],
  ])('%s refuses a request without a token, and reaches no database', async (_field, source) => {
    const result = await run(source);
    expect(result.errors?.map(String).join()).toMatch(/Unauthenticated|Authentication required/);
    expect(driver.session).not.toHaveBeenCalled();
  });

  it('no generated mutation deletes a model, at the top level or nested', () => {
    const mutation = schema.getMutationType()!;
    expect(Object.keys(mutation.getFields())).not.toContain('deleteModels');
    expect(Object.keys(mutation.getFields())).toContain('deleteModel');
    // A nested delete is a `<Type><Field>DeleteFieldInput` for the relationship field; those of the fields that
    // target a Model are named after them.
    const nestedModelDeletes = Object.keys(schema.getTypeMap()).filter((name) =>
      /^(Folder|Component|SecurityBoundary|Data|Module|Analysis|Issue)(Models|Model|RepresentedModel)DeleteFieldInput$/.test(name),
    );
    expect(nestedModelDeletes).toEqual([]);
    // The check itself: the other fields of those types keep their nested deletes.
    expect(Object.keys(schema.getTypeMap())).toContain('FolderChildrenFoldersDeleteFieldInput');
  });
});

describe('the auth-disabled schema', () => {
  it('carries the same fields without @authentication', () => {
    const doc = parse(stripAuthentication(SDL));
    for (const [root, fields] of Object.entries(FIELDS)) {
      const type = doc.definitions.find(
        (d): d is ObjectTypeDefinitionNode => d.kind === Kind.OBJECT_TYPE_DEFINITION && d.name.value === root,
      )!;
      for (const [name, sig] of Object.entries(fields)) {
        const field = type.fields!.find((f) => f.name.value === name)!;
        const args = (field.arguments ?? []).map((a) => `${a.name.value}: ${print(a.type)}`).join(', ');
        expect(`${name}(${args}): ${print(field.type)}`).toBe(`${name}${sig}`);
        expect((field.directives ?? []).map((d) => d.name.value)).not.toContain('authentication');
      }
    }
  });
});
