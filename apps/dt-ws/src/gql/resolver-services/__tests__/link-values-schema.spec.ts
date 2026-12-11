import * as fs from 'fs';
import * as path from 'path';
import { Logger } from '@nestjs/common';
import { Neo4jGraphQL } from '@neo4j/graphql';
import { GraphQLInputObjectType, GraphQLObjectType, GraphQLSchema, getNamedType, graphql } from 'graphql';
import { populateAuthoredByOnCreate, stampCreatedByUserOnCreate } from '../../populated-by/authored-by';
import { AuthorizationService } from '../../services/authorization.service';
import { LinkValuesService } from '../link-values.service';

/**
 * The link-value fields on the production schema with OIDC configured, served by the real resolvers, and no database:
 * the library's version probe is answered by a stand-in transaction, and the resolvers' own driver records whether a
 * session was opened.
 */

const SDL = fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'schema', 'schema.graphql'), 'utf8');
const JWKS = 'https://jwks.invalid/.well-known/jwks.json';
const versionProbe = { run: async () => ({ records: [['5.20.0', 'enterprise']] }) };

let schema: GraphQLSchema;
const driver = { session: jest.fn() };

beforeAll(async () => {
  const configService: any = { get: (key: string) => (key === 'gql' ? { oidcJwksUri: JWKS } : 'memgraph') };
  const loggers = [jest.spyOn(Logger.prototype, 'log'), jest.spyOn(Logger.prototype, 'warn')];
  loggers.forEach((spy) => spy.mockImplementation(() => undefined));
  const registry: any = { getLinkFieldContributions: () => [] };
  const service = new LinkValuesService(driver, configService, new AuthorizationService(configService), registry);
  const warn = console.warn;
  console.warn = () => undefined; // "Custom resolver … has not been provided": only these two are needed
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

describe('link values on the authenticated schema', () => {
  it.each([
    ['linkValues', '{ linkValues(modelId: "m1") { holderId dataItemId values recordedAt conflicts edgeCount } }'],
    ['linkItemFieldValues', '{ linkItemFieldValues(modelId: "m1") { fields { key schema label } items { dataItemId classId values writable } } }'],
    [
      'setLinkValues',
      'mutation { setLinkValues(modelId: "m1", links: [{ holderId: "c1", dataItemId: "d1", values: { dtx_example_level: "low" } }]) ' +
        '{ success written refusals { index code keys } errorCode errorMessage } }',
    ],
  ])('%s takes its documented shape, and refuses a request without a token before any database', async (_field, source) => {
    const result = await run(source);
    const errors = result.errors?.map(String).join() ?? '';
    // Refused for want of a token, before any resolver reaches the database.
    expect(errors).toMatch(/Unauthenticated|Authentication required/);
    expect(errors).not.toMatch(/is not defined|Cannot query field/);
    expect(driver.session).not.toHaveBeenCalled();
  });

  it('exposes no property of a HANDLES edge: the connections to a data item carry none', () => {
    const edges = Object.values(schema.getTypeMap()).filter(
      (type): type is GraphQLObjectType =>
        type instanceof GraphQLObjectType &&
        'cursor' in type.getFields() &&
        'node' in type.getFields() &&
        getNamedType(type.getFields().node.type).name === 'Data',
    );
    expect(edges.length).toBeGreaterThan(0);
    for (const edge of edges) expect(Object.keys(edge.getFields()).sort()).toEqual(['cursor', 'node']);
  });

  it('has no input that names a contributed key, so no generated write or filter reaches one', () => {
    const inputs = Object.values(schema.getTypeMap()).filter(
      (type): type is GraphQLInputObjectType => type instanceof GraphQLInputObjectType,
    );
    expect(inputs.length).toBeGreaterThan(0);
    for (const input of inputs) {
      for (const field of Object.keys(input.getFields())) expect(field.startsWith('dtx_')).toBe(false);
    }
  });
});
