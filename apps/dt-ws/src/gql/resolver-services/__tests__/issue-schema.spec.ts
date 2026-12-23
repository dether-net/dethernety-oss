import { readFileSync } from 'fs';
import * as path from 'path';
import { Logger } from '@nestjs/common';
import { GraphQLEnumType, GraphQLInputObjectType, GraphQLObjectType, GraphQLSchema, Kind, graphql, parse, print } from 'graphql';
import { PRODUCTION_SDL, buildProductionSchema } from '../../../../test/integration/production-schema';
import { AuthorizationService } from '../../services/authorization.service';
import { IssueServiceResolverService } from '../issue-service-resolver.service';
import * as contract from '../shared/issues/contract';

/**
 * The issue service's types on the production schema, composed by the installed @neo4j/graphql: every one is served as
 * the schema file declares it, and the library generates nothing for them. An issue is read and written through the
 * service only: no generated type, query or mutation reaches one.
 */

const TYPES = ['IssueRef', 'IssueLink', 'IssueRecord', 'IssueEntry', 'IssueList', 'IssueDetail', 'IssueLinkTarget', 'IssueModelDeleteCount'];
const INPUTS = ['IssueRecordCreateInput', 'IssueRecordUpdateInput', 'IssueRevInput'];
const ENUMS: Record<string, readonly string[]> = {
  IssueStatus: contract.ISSUE_STATUSES,
  IssueCloseReason: contract.ISSUE_CLOSE_REASONS,
  IssueSeverity: contract.ISSUE_SEVERITIES,
  IssueLinkKind: contract.ISSUE_LINK_KINDS,
  IssueLinkState: contract.ISSUE_LINK_STATES,
  IssueEntryKind: contract.ISSUE_ENTRY_KINDS,
};
const FIELDS: Record<'Query' | 'Mutation', Record<string, string>> = {
  Query: {
    issueList: '(modelId: ID): IssueList!',
    issueDetail: '(id: ID!): IssueDetail',
    issueLinkTargets: '(ids: [ID!]!): [IssueLinkTarget!]!',
    issueModelDeleteCount: '(modelId: ID!): IssueModelDeleteCount!',
  },
  Mutation: {
    issueCreate: '(input: IssueRecordCreateInput!): ID!',
    issueUpdate: '(id: ID!, expectedRev: Int!, input: IssueRecordUpdateInput!): Boolean!',
    issueSetStatus: '(id: ID!, expectedRev: Int!, status: IssueStatus!, closeReason: IssueCloseReason, note: String): Boolean!',
    issueCloseAsDuplicates: '(survivorId: ID!, duplicates: [IssueRevInput!]!): Boolean!',
    issueLink: '(id: ID!, targetIds: [ID!]!): Boolean!',
    issueUnlink: '(id: ID!, linkId: ID!): Boolean!',
    issueAddNote: '(id: ID!, text: String!): ID',
    issueUpdateNote: '(id: ID!, entryId: ID!, text: String!): Boolean!',
    issueDeleteNote: '(id: ID!, entryId: ID!): Boolean!',
    issueDelete: '(id: ID!, expectedRev: Int!): Boolean!',
  },
};

let schema: GraphQLSchema;
beforeAll(async () => {
  schema = await buildProductionSchema('auth');
}, 60_000);

/** A definition's fields as the schema file declares them: `name: Type`. */
function declared(name: string): string[] {
  const definition = parse(PRODUCTION_SDL).definitions.find((d) => 'name' in d && d.name?.value === name);
  if (definition?.kind !== Kind.OBJECT_TYPE_DEFINITION && definition?.kind !== Kind.INPUT_OBJECT_TYPE_DEFINITION) {
    throw new Error(`${name} is not in the schema file`);
  }
  return (definition.fields ?? []).map((f) => `${f.name.value}: ${print(f.type)}`);
}

describe('the issue types on the composed schema', () => {
  it.each([...TYPES, ...INPUTS])('%s has exactly the fields the schema file declares', (name) => {
    const type = schema.getType(name) as GraphQLObjectType | GraphQLInputObjectType;
    expect(Object.values(type.getFields()).map((f) => `${f.name}: ${String(f.type)}`)).toEqual(declared(name));
  });

  it.each(Object.entries(ENUMS))('%s has the values of the contract', (name, values) => {
    expect((schema.getType(name) as GraphQLEnumType).getValues().map((v) => v.value)).toEqual(values);
  });

  it('nothing is generated for them, nor for an issue', () => {
    const own = [...TYPES, ...INPUTS, ...Object.keys(ENUMS)];
    // What the library generates for a type is named after it: <Type>Where, <Type>Sort, <Type>sConnection, ...
    const generated = Object.keys(schema.getTypeMap()).filter((name) =>
      /^(Create|Update)?(IssueRef|IssueLink|IssueRecord|IssueEntry|IssueEntries|IssueList|IssueDetail|IssueModelDelete|IssueRev)/.test(name),
    );
    expect(generated.filter((name) => !own.includes(name))).toEqual([]);
    const roots = [...Object.keys(schema.getQueryType()!.getFields()), ...Object.keys(schema.getMutationType()!.getFields())];
    expect(roots.filter((name) => /issue(Ref|Link|Record|Entr|List|Detail)/i.test(name)).sort()).toEqual(
      ['issueDetail', 'issueLink', 'issueLinkTargets', 'issueList'].sort(),
    );
    const old = ['issues', 'issuesConnection', 'createIssues', 'updateIssues', 'deleteIssues', 'addElementsToIssue', 'removeElementFromIssue'];
    expect(roots.filter((name) => old.includes(name))).toEqual([]);
    expect(['Issue', 'IssueElement', 'IssueCreateInput'].filter((name) => schema.getType(name))).toEqual([]);
  });

  it('has the root fields with their signatures', () => {
    for (const [root, fields] of Object.entries(FIELDS)) {
      const type = root === 'Query' ? schema.getQueryType()! : schema.getMutationType()!;
      for (const [name, signature] of Object.entries(fields)) {
        const field = type.getFields()[name];
        expect(`${name}(${field.args.map((a) => `${a.name}: ${String(a.type)}`).join(', ')}): ${String(field.type)}`).toBe(name + signature);
      }
    }
  });
});

describe('the resolvers', () => {
  const driver = { session: jest.fn() };
  const config: any = { get: (key: string) => (key === 'gql' ? { oidcJwksUri: 'https://jwks.invalid' } : 'memgraph') };
  const service = new IssueServiceResolverService(driver, config, new AuthorizationService(config));
  const resolvers = service.getResolvers() as Record<string, Record<string, (parent: unknown, args: unknown, context: unknown) => Promise<unknown>>>;
  const each = Object.entries(FIELDS).flatMap(([root, fields]) => Object.keys(fields).map((name) => [root, name] as const));

  beforeEach(() => {
    for (const level of ['log', 'warn'] as const) jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('are one per root field', () => {
    for (const [root, fields] of Object.entries(FIELDS)) expect(Object.keys(resolvers[root])).toEqual(Object.keys(fields));
  });

  it.each(each)('%s.%s refuses a request without a user, and reaches no database', async (root, name) => {
    await expect(resolvers[root][name](null, { input: {} }, {})).rejects.toThrow(/Authentication required|Unauthenticated/);
    expect(driver.session).not.toHaveBeenCalled();
  });

  it.each(each)('%s.%s asks the authorization service, and a refusal reaches no database', async (root, name) => {
    const check = jest.fn(async () => ({ allowed: false, reason: 'not yours' }));
    const refusing: any = { extractAuthContext: () => ({ user: { sub: 'u' } }), checkAuthorization: check };
    const own = new IssueServiceResolverService(driver, config, refusing).getResolvers() as typeof resolvers;
    await expect(own[root][name](null, { input: {} }, {})).rejects.toThrow('not yours');
    expect(check).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ operationName: name, operationType: root.toLowerCase() }));
    expect(driver.session).not.toHaveBeenCalled();
  });

  it('a stamp in the input is refused by the schema', async () => {
    const source = 'mutation { issueCreate(input: { classId: "c", name: "n", createdBy: "someone" }) }';
    expect((await graphql({ schema, source })).errors?.map(String).join()).toMatch(/createdBy/);
  });
});

describe('the contract', () => {
  it('is the same file in dt-core, byte for byte', () => {
    const here = readFileSync(path.join(__dirname, '../shared/issues/contract.ts'));
    const there = readFileSync(path.join(__dirname, '../../../../../../packages/dt-core/src/dt-issues/issues.ts'));
    expect(here.equals(there)).toBe(true);
  });
});
