import * as fs from 'fs';
import * as path from 'path';
import {
  extendSchema,
  FieldNode,
  getNamedType,
  getVariableValues,
  GraphQLObjectType,
  GraphQLSchema,
  Kind,
  OperationDefinitionNode,
  parse,
  print,
  TypeInfo,
  validate,
  visit,
  visitWithTypeInfo,
} from 'graphql';
// The documents are validated against the schema the platform serves, built in-process with no database.
import { buildProductionSchema } from '../../../test/integration/production-schema';

/**
 * Every GraphQL document dt-core sends, validated against the platform's schema: a field or argument the schema does
 * not have fails here instead of failing the request. The documents are read from dt-core's source (`*-gql.ts`): dt-core
 * is ESM-only, and this Jest config cannot import it.
 *
 * Validation sees the document, not the variables dt-core builds at run time, so the `where` shapes of its filter
 * builders are checked too, with the same variable coercion the request goes through. Those shapes are copied by hand
 * from dt-core and pinned there by find-analyses.test.ts and Dethereal's manage-controls test;
 * the link inputs of its relationship writers are pinned by assign-control-idempotent.test.ts and
 * dataitem-controls.test.ts.
 */

const DT_CORE_SRC = path.join(__dirname, '../../../../../packages/dt-core/src');

interface Operation {
  file: string;
  name: string;
  source: string;
}

/** Each `export const <NAME> = gql`…`` in dt-core, with `${CONST}` taken from a string constant of the same file. */
function dtCoreOperations(): Operation[] {
  const files = fs
    .readdirSync(DT_CORE_SRC, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('-gql.ts') && !file.includes('__tests__'));
  return files.flatMap((file) => {
    const text = fs.readFileSync(path.join(DT_CORE_SRC, file), 'utf8');
    const constants = new Map<string, string>();
    for (const match of text.matchAll(/const (\w+)\s*=\s*(?:`([^`]*)`|'([^']*)'|"([^"]*)")/g)) {
      constants.set(match[1], match[2] ?? match[3] ?? match[4]);
    }
    return [...text.matchAll(/export const (\w+)\s*=\s*gql`([\s\S]*?)`/g)].map((match) => ({
      file,
      name: match[1],
      source: match[2].replace(/\$\{(\w+)\}/g, (whole, constant: string) => {
        const value = constants.get(constant);
        if (value === undefined) throw new Error(`${file}: ${match[1]} interpolates ${constant}, not a string constant`);
        return value;
      }),
    }));
  });
}

const OSS_ROOT = path.join(__dirname, '../../../../..');

/**
 * The dt-core documents that query a field a module contributes, with the module's own definition of each field and
 * the module source that holds it. The base schema has no modules, so such a document is validated against the base
 * schema extended with these fields, and each definition must still appear, as written, in the module's source: a
 * change on either side fails here.
 */
const MODULE_FIELDS: Record<string, { source: string; queryFields: string[] }> = {
  HIDDEN_EDGE_CANDIDATES: {
    source: 'modules/dethernety-hidden-edges/src/DethernetyHiddenEdgesModule.ts',
    queryFields: ['hiddenEdgeCandidates(modelId: ID!, options: String): String'],
  },
  GRAPH_REACH: {
    source: 'modules/dethernety-graph-tools/src/DethernetyGraphToolsModule.ts',
    queryFields: ['graphReach(modelId: ID!, args: String!): String'],
  },
  GRAPH_ROUTES: {
    source: 'modules/dethernety-graph-tools/src/DethernetyGraphToolsModule.ts',
    queryFields: ['graphRoutes(modelId: ID!, args: String!): String'],
  },
  GRAPH_CHOKE_POINTS: {
    source: 'modules/dethernety-graph-tools/src/DethernetyGraphToolsModule.ts',
    queryFields: ['graphChokePoints(modelId: ID!, args: String!): String'],
  },
  GRAPH_TOOLS_INFO: {
    source: 'modules/dethernety-graph-tools/src/DethernetyGraphToolsModule.ts',
    queryFields: ['graphToolsInfo: String'],
  },
};

let schema: GraphQLSchema;

beforeAll(async () => {
  schema = await buildProductionSchema('noauth');
}, 60_000);

const operations = dtCoreOperations();

/** The schema a document is validated against: the base schema, plus the module fields it queries. */
const schemaFor = (name: string): GraphQLSchema => {
  const fields = MODULE_FIELDS[name]?.queryFields;
  return fields ? extendSchema(schema, parse(`extend type Query {\n${fields.join('\n')}\n}`)) : schema;
};

describe('dt-core GraphQL documents', () => {
  it('finds them', () => {
    expect(operations.length).toBeGreaterThan(100);
  });

  it.each(operations.map((op) => [`${op.file} ${op.name}`, op] as const))('%s validates against the schema', (_label, op) => {
    expect(validate(schemaFor(op.name), parse(op.source)).map(String)).toEqual([]);
  });

  it.each(Object.entries(MODULE_FIELDS))('%s: its module fields are dt-core documents the module still defines', (name, { source, queryFields }) => {
    expect(operations.map((op) => op.name)).toContain(name);
    const text = fs.readFileSync(path.join(OSS_ROOT, source), 'utf8');
    for (const field of queryFields) expect(text).toContain(field);
  });
});

describe('the risk register documents', () => {
  const RISK_DOCUMENTS: Record<string, string> = {
    RISK_REGISTER: 'riskRegister',
    RISK_REGISTER_ALL: 'riskRegisterAll',
    RISK_REGISTER_CREATE: 'riskRegisterCreate',
    RISK_REGISTER_UPDATE: 'riskRegisterUpdate',
    RISK_REGISTER_LINK: 'riskRegisterLink',
    RISK_REGISTER_UNLINK: 'riskRegisterUnlink',
    RISK_REGISTER_RELINK: 'riskRegisterRelink',
    RISK_REGISTER_SET_STATUS: 'riskRegisterSetStatus',
    RISK_REGISTER_DELETE: 'riskRegisterDelete',
  };

  it.each(Object.entries(RISK_DOCUMENTS))('%s sends %s every argument, each typed as the schema types it', (name, field) => {
    expectSchemaArguments(name, field);
  });

  it('riskRegisterAll coerces without modelIds and with a list of them', () => {
    expect(variableErrors('RISK_REGISTER_ALL', {})).toEqual([]);
    expect(variableErrors('RISK_REGISTER_ALL', { modelIds: ['m-1', 'm-2'] })).toEqual([]);
  });
});

describe('the issue service documents', () => {
  const ISSUE_DOCUMENTS: Record<string, string> = {
    ISSUE_LIST: 'issueList',
    ISSUE_DETAIL: 'issueDetail',
    ISSUE_LINK_TARGETS: 'issueLinkTargets',
    ISSUE_CREATE: 'issueCreate',
    ISSUE_UPDATE: 'issueUpdate',
    ISSUE_SET_STATUS: 'issueSetStatus',
    ISSUE_LINK: 'issueLink',
    ISSUE_UNLINK: 'issueUnlink',
    ISSUE_ADD_NOTE: 'issueAddNote',
    ISSUE_UPDATE_NOTE: 'issueUpdateNote',
    ISSUE_DELETE_NOTE: 'issueDeleteNote',
    ISSUE_MODEL_DELETE_COUNT: 'issueModelDeleteCount',
    ISSUE_CLOSE_AS_DUPLICATES: 'issueCloseAsDuplicates',
    ISSUE_DELETE: 'issueDelete',
  };

  it.each(Object.entries(ISSUE_DOCUMENTS))('%s sends %s every argument, each typed as the schema types it', (name, field) => {
    expectSchemaArguments(name, field);
  });

  it('ISSUE_CLASSES reads each class with its template and its module', () => {
    const definition = parse(operations.find((op) => op.name === 'ISSUE_CLASSES')!.source).definitions[0] as OperationDefinitionNode;
    const root = definition.selectionSet.selections[0] as FieldNode;
    expect(root.name.value).toBe('issueClasses');
    const selected = root.selectionSet!.selections.map((s) => (s as FieldNode).name.value).sort();
    expect(selected).toEqual(['category', 'description', 'id', 'module', 'name', 'template']);
  });

  it.each(['ISSUE_LIST', 'ISSUE_DETAIL', 'ISSUE_LINK_TARGETS', 'ISSUE_MODEL_DELETE_COUNT'])('%s selects every field of every type it reads', (name) => {
    const typeInfo = new TypeInfo(schema);
    visit(
      parse(operations.find((op) => op.name === name)!.source),
      visitWithTypeInfo(typeInfo, {
        Field(node) {
          const type = getNamedType(typeInfo.getType());
          if (!node.selectionSet || !(type instanceof GraphQLObjectType)) return;
          const selected = node.selectionSet.selections.map((s) => (s as FieldNode).name.value).sort();
          expect({ type: type.name, selected }).toEqual({ type: type.name, selected: Object.keys(type.getFields()).sort() });
        },
      }),
    );
  });
});

describe('the report details documents', () => {
  const REPORT_DETAILS_DOCUMENTS: Record<string, string> = {
    REPORT_DETAILS: 'reportDetails',
    SUGGEST_REPORT_DETAILS: 'suggestReportDetails',
    SET_REPORT_DETAILS: 'setReportDetails',
  };

  it.each(Object.entries(REPORT_DETAILS_DOCUMENTS))('%s sends %s every argument, each typed as the schema types it', (name, field) => {
    expectSchemaArguments(name, field);
  });

  // dt-core reads every key the type has; a field the schema adds or drops fails here instead of going unread.
  it.each(Object.keys(REPORT_DETAILS_DOCUMENTS))('%s selects every field of ReportDetails and of its custom fields', (name) => {
    const op = operations.find((candidate) => candidate.name === name);
    expect(op).toBeDefined();
    const definition = parse(op!.source).definitions[0] as OperationDefinitionNode;
    const root = definition.selectionSet.selections[0] as FieldNode;
    const names = (node: FieldNode) => (node.selectionSet?.selections ?? []).map((s) => (s as FieldNode).name.value).sort();
    const fieldsOf = (type: string) => Object.keys((schema.getType(type) as GraphQLObjectType).getFields()).sort();
    expect(names(root)).toEqual(fieldsOf('ReportDetails'));
    const custom = root.selectionSet!.selections.find((s) => (s as FieldNode).name.value === 'customFields') as FieldNode;
    expect(names(custom)).toEqual(fieldsOf('ReportDetailField'));
  });
});

/**
 * The named dt-core operation sends its root field every argument, each through a variable typed as the schema types
 * the argument: validation lets a variable be stricter than its argument, this does not.
 */
function expectSchemaArguments(name: string, field: string): void {
  const op = operations.find((candidate) => candidate.name === name);
  expect(op).toBeDefined();
  const definition = parse(op!.source).definitions[0] as OperationDefinitionNode;
  const root = definition.operation === 'query' ? schema.getQueryType() : schema.getMutationType();
  const schemaField = root?.getFields()[field];
  expect(schemaField).toBeDefined();
  const selection = definition.selectionSet.selections[0] as FieldNode;
  expect(selection.name.value).toBe(field);
  const variableTypes = new Map((definition.variableDefinitions ?? []).map((v) => [v.variable.name.value, print(v.type)]));
  const sent = (selection.arguments ?? []).map((arg) => {
    expect(arg.value.kind).toBe(Kind.VARIABLE);
    return `${arg.name.value}: ${variableTypes.get((arg.value as { name: { value: string } }).name.value)}`;
  });
  expect(sent.sort()).toEqual(schemaField!.args.map((arg) => `${arg.name}: ${String(arg.type)}`).sort());
}

/** The variable errors for `variables` on the named dt-core operation, as the request's coercion reports them. */
function variableErrors(name: string, variables: Record<string, unknown>): string[] {
  const op = operations.find((candidate) => candidate.name === name);
  if (!op) throw new Error(`${name} not found in dt-core`);
  const definition = parse(op.source).definitions[0] as OperationDefinitionNode;
  return (getVariableValues(schema, definition.variableDefinitions ?? [], variables).errors ?? []).map(String);
}

describe('the where shapes dt-core builds', () => {
  it.each([
    ['findAnalyses by element', 'FIND_ANALYSES', { condition: { AND: { element: { some: { id: { eq: 'm' } } } } } }],
    [
      'findAnalyses by class and module',
      'FIND_ANALYSES',
      { condition: { AND: { analysisClass: { single: { type: { eq: 't' }, module: { single: { id: { eq: 'mod' } } } } } } } },
    ],
    ['Dethereal\'s control-class lookup by module', 'GET_CONTROL_CLASSES', { moduleWhere: { id: { eq: 'mod' } }, classWhere: {} }],
  ])('%s coerces', (_label, name, variables) => {
    expect(variableErrors(name, variables)).toEqual([]);
  });

  it('would refuse the shapes these replaced', () => {
    expect(variableErrors('FIND_ANALYSES', { condition: { AND: { module: { single: { id: { eq: 'mod' } } } } } })).not.toEqual([]);
    expect(variableErrors('GET_CONTROL_CLASSES', { moduleWhere: { id: 'mod' }, classWhere: {} })).not.toEqual([]);
  });
});

describe('the link inputs dt-core builds', () => {
  it.each([
    [
      'assignControlToElements on the four typed paths',
      'ASSIGN_CONTROL_TO_ELEMENTS',
      {
        controlId: 'c',
        input: Object.fromEntries(
          ['supportedComponents', 'supportedBoundaries', 'supportedDataFlows', 'supportedData'].map((field) => [
            field,
            { connect: [{ where: { node: { id: { in: ['e'] } } } }] },
          ]),
        ),
      },
    ],
    [
      'a data item\'s controls written whole',
      'UPDATE_DATA_ITEM',
      { dataId: 'd', input: { controls: { disconnect: {}, connect: [{ where: { node: { id: { in: ['c'] } } } }] } } },
    ],
    [
      'a data item\'s controls written as a delta',
      'UPDATE_DATA_ITEM',
      {
        dataId: 'd',
        input: {
          controls: {
            connect: [{ where: { node: { id: { in: ['c2'] } } } }],
            disconnect: [{ where: { node: { id: { in: ['c1'] } } } }],
          },
        },
      },
    ],
    [
      'a data item created with controls',
      'ADD_DATA_ITEM',
      { input: [{ name: 'n', controls: { connect: [{ where: { node: { id: { in: ['c'] } } } }] } }] },
    ],
  ])('%s coerces', (_label, name, variables) => {
    expect(variableErrors(name, variables)).toEqual([]);
  });
});

/**
 * Every selection of type Data in the document that selects more than the id, by the field it sits under, with
 * whether it carries `controls { id }`.
 */
function dataSelections(source: string): Array<{ field: string; hasControls: boolean }> {
  const typeInfo = new TypeInfo(schema);
  const found: Array<{ field: string; hasControls: boolean }> = [];
  const fieldsOf = (node: FieldNode) =>
    (node.selectionSet?.selections ?? []).filter((s): s is FieldNode => s.kind === Kind.FIELD);
  visit(
    parse(source),
    visitWithTypeInfo(typeInfo, {
      Field(node) {
        const type = typeInfo.getType();
        if (!node.selectionSet || !type || getNamedType(type).name !== 'Data') return;
        // A control's own list of the data items it supports names them; it is not a data item's record.
        if (node.name.value === 'supportedData') return;
        // The walk reads a selection's own fields; a fragment there would hide what it selects, so it is refused.
        if (node.selectionSet.selections.some((s) => s.kind !== Kind.FIELD)) {
          found.push({ field: `${node.name.value} (a fragment the check cannot read)`, hasControls: false });
          return;
        }
        const fields = fieldsOf(node);
        if (fields.every((f) => f.name.value === 'id' || f.name.value === '__typename')) return;
        const controls = fields.find((f) => f.name.value === 'controls');
        found.push({ field: node.name.value, hasControls: !!controls && fieldsOf(controls).some((f) => f.name.value === 'id') });
      },
    }),
  );
  return found;
}

/**
 * A client that caches data items replaces each one wholesale with what a mutation returns, so a selection that leaves
 * `controls` out strips the item's controls from the cache after any element edit: the controls disappear from view,
 * re-adding one appends a parallel edge, and removing one cannot be done until a reload. Every selection of a data
 * item beyond its id therefore carries its controls. The exceptions read data items for something else and feed no
 * such cache.
 */
describe('dt-core selections of a data item', () => {
  // The analysis document lists the data items an analysis is linked to, by name.
  const EXCEPT = new Set(['FIND_ANALYSES']);
  // Built inside the tests: the schema the selections are typed against is built in beforeAll.
  const selecting = () =>
    operations.map((op) => ({ op, selections: dataSelections(op.source) })).filter(({ selections }) => selections.length > 0);

  it('finds them', () => {
    expect(selecting().map(({ op }) => op.name)).toEqual(expect.arrayContaining(['ADD_DATA_ITEM', 'UPDATE_DATA_ITEM', 'DUMP_MODEL_DATA']));
  });

  it('selects the controls of every data item it reads', () => {
    const missing = selecting()
      .filter(({ op }) => !EXCEPT.has(op.name))
      .flatMap(({ op, selections }) => selections.filter((s) => !s.hasControls).map((s) => `${op.file} ${op.name} (${s.field})`));
    expect(missing).toEqual([]);
  });

  it('excepts only documents that select data items', () => {
    const names = new Set(selecting().map(({ op }) => op.name));
    expect([...EXCEPT].filter((name) => !names.has(name))).toEqual([]);
  });
});
