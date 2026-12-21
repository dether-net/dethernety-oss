import * as fs from 'fs';
import * as path from 'path';
import { Logger } from '@nestjs/common';
import { Neo4jGraphQL } from '@neo4j/graphql';
import {
  GraphQLEnumType,
  GraphQLInputObjectType,
  GraphQLObjectType,
  GraphQLSchema,
  getNamedType,
  graphql,
  parse,
  validate,
} from 'graphql';
import { SECRECY_PERIOD_FACT } from '@dethernety/dt-module';
import { populateAuthoredByOnCreate, stampCreatedByUserOnCreate } from '../../populated-by/authored-by';
import { AuthorizationService } from '../../services/authorization.service';
import { LinkValuesService } from '../link-values.service';
import { ProtectionFactsService } from '../protection-facts.service';
import { NO_HELD_EVALUATION } from '../held-evaluation.port';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { stripAuthentication } = require('../../../../../../scripts/generate-noauth-schema.js');

/**
 * The link-value fields on the production schema with OIDC configured, served by the real resolvers, and no database:
 * the library's version probe is answered by a stand-in transaction, and the resolvers' own driver records whether a
 * session was opened.
 */

const SDL = fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'schema', 'schema.graphql'), 'utf8');
const JWKS = 'https://jwks.invalid/.well-known/jwks.json';
const versionProbe = { run: async () => ({ records: [['5.20.0', 'enterprise']] }) };

let schema: GraphQLSchema;
/** The variant served where OIDC is not configured: the same SDL with @authentication stripped. */
let noauthSchema: GraphQLSchema;
const driver = { session: jest.fn() };

beforeAll(async () => {
  const configService: any = { get: (key: string) => (key === 'gql' ? { oidcJwksUri: JWKS } : 'memgraph') };
  const loggers = [jest.spyOn(Logger.prototype, 'log'), jest.spyOn(Logger.prototype, 'warn')];
  loggers.forEach((spy) => spy.mockImplementation(() => undefined));
  const registry: any = { getLinkFieldContributions: () => [] };
  const authorization = new AuthorizationService(configService);
  const links = new LinkValuesService(driver, configService, authorization, registry, NO_HELD_EVALUATION).getResolvers();
  const facts = new ProtectionFactsService(driver, configService, authorization, NO_HELD_EVALUATION).getResolvers();
  const resolvers = {
    Query: { ...links.Query, ...facts.Query },
    Mutation: { ...links.Mutation, ...facts.Mutation },
  };
  const callbacks = { populateAuthoredByOnCreate, stampCreatedByUserOnCreate };
  const warn = console.warn;
  console.warn = () => undefined; // "Custom resolver … has not been provided": only these are needed here
  try {
    schema = await new Neo4jGraphQL({
      typeDefs: SDL,
      features: { authorization: { key: { url: JWKS } }, populatedBy: { callbacks } },
      resolvers,
    }).getSchema();
    noauthSchema = await new Neo4jGraphQL({
      typeDefs: stripAuthentication(SDL),
      features: { populatedBy: { callbacks } },
      resolvers,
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

/** The platform-written fields: only their own mutations or the server's evaluation write them. */
const LOCKED = ['secrecyPeriod', 'secretUntil', 'heldData', 'aboutDataIds', 'aboutData', 'ofClassId', 'questionKey'];
/**
 * Inputs that only read: filters (aggregation filters included) and sorts. A field of a locked name may appear on these,
 * and on no other input.
 */
const READ_SIDE = /(Where|WhereInput|Sort|Filters?)$/;

describe('the protection facts and findings on the schema', () => {
  it.each([
    [
      'setDataProtectionFacts',
      'mutation { setDataProtectionFacts(dataItemId: "d1", secrecyPeriod: up_to_5y, secretUntil: null) { success errorCode errorMessage } }',
    ],
  ])('%s takes its documented shape, and refuses a request without a token before any database', async (_field, source) => {
    const result = await run(source);
    const errors = result.errors?.map(String).join() ?? '';
    expect(errors).toMatch(/Unauthenticated|Authentication required/);
    expect(errors).not.toMatch(/is not defined|Cannot query field|Expected type/);
    expect(driver.session).not.toHaveBeenCalled();
  });

  it.each([
    ['reconcileHeldFindings', 'mutation { reconcileHeldFindings(modelId: "m1") { pairsEvaluated findingsWritten findingsDeleted } }'],
    ['findingEvaluationContext', '{ findingEvaluationContext(exposureId: "e1") { kind classId classPolicyHash inputs { dataItemId input stampedHash } } }'],
    ['the finding fields', '{ exposures { id heldData questionKey ofClassId aboutData { id name secrecyPeriod secretUntil } } }'],
    ['the held findings about an item', '{ exposures(where: { heldData: { eq: true }, aboutData: { some: { id: { eq: "d1" } } } }) { id } }'],
  ])('declares %s in its documented shape', (_name, source) => {
    expect(validate(schema, parse(source)).map(String)).toEqual([]);
  });

  it('serves the enumeration with the platform descriptor\'s values, in select order, each described by its title', () => {
    const values = (name: string) => (schema.getType(name) as GraphQLEnumType).getValues();
    expect(values('SecrecyPeriod').map((v) => v.name)).toEqual(SECRECY_PERIOD_FACT.values.map((v) => v.value));
    expect(values('SecrecyPeriod').map((v) => v.description)).toEqual(SECRECY_PERIOD_FACT.values.map((v) => v.title));
    expect(values('FindingEvaluationKind').map((v) => v.name)).toEqual(['element', 'held']);
  });

  it.each([
    ['the authenticated schema', () => schema],
    ['the schema served without authentication', () => noauthSchema],
  ])('on %s, lets no write reach a platform-written field: a locked name is on read-side inputs only', (_name, of) => {
    const writable: string[] = [];
    let readSide = 0;
    for (const type of Object.values(of().getTypeMap())) {
      if (!(type instanceof GraphQLInputObjectType)) continue;
      for (const field of Object.keys(type.getFields())) {
        if (!LOCKED.some((locked) => field === locked || field.startsWith(`${locked}_`))) continue;
        if (READ_SIDE.test(type.name)) readSide++;
        else writable.push(`${type.name}.${field}`);
      }
    }
    expect(writable).toEqual([]);
    // The check reaches the fields: they are filterable.
    expect(readSide).toBeGreaterThan(0);
  });
});
