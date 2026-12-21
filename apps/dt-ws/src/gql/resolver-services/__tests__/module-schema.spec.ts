import * as fs from 'fs';
import * as path from 'path';
import { Neo4jGraphQL } from '@neo4j/graphql';
import { GraphQLInputObjectType, GraphQLSchema } from 'graphql';
import { populateAuthoredByOnCreate, stampCreatedByUserOnCreate } from '../../populated-by/authored-by';

/**
 * A Module node is written by the platform's install. A client may update its configuration attributes and nothing
 * the install records: not its name, version, description, path, rebind policy or install status. It may not create or
 * delete a module.
 */

const SDL = fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'schema', 'schema.graphql'), 'utf8');

let schema: GraphQLSchema;

beforeAll(async () => {
  const warn = console.warn;
  console.warn = () => undefined; // custom resolvers are not provided here
  try {
    schema = await new Neo4jGraphQL({
      typeDefs: SDL,
      features: { populatedBy: { callbacks: { populateAuthoredByOnCreate, stampCreatedByUserOnCreate } } },
    }).getSchema();
  } finally {
    console.warn = warn;
  }
});

const RECORDED_BY_INSTALL = [
  'name',
  'version',
  'description',
  'path',
  'idRebindPolicy',
  'lastInstallStatus',
  'lastAttemptedInstall',
  'lastAuthoritativeInstall',
  'lastInstallClassIds',
];

describe('the Module type on the generated schema', () => {
  it('offers updateModules but no create or delete of a module', () => {
    const mutations = Object.keys(schema.getMutationType()!.getFields());
    expect(mutations).toContain('updateModules');
    expect(mutations).not.toContain('createModules');
    expect(mutations).not.toContain('deleteModules');
  });

  it('serves a finding\'s question key, and no client input can set it', () => {
    expect(Object.keys((schema.getType('Exposure') as any).getFields())).toContain('questionKey');
    for (const name of ['ExposureCreateInput', 'ExposureUpdateInput']) {
      const fields = Object.keys((schema.getType(name) as GraphQLInputObjectType).getFields());
      expect([name, fields.includes('questionKey')]).toEqual([name, false]);
    }
  });

  describe('a held finding\'s items', () => {
    const inputFields = (name: string) => Object.keys((schema.getType(name) as GraphQLInputObjectType).getFields());

    it('serves them as a relationship, filterable by item, with no list of ids beside it', () => {
      const fields = Object.keys((schema.getType('Exposure') as any).getFields());
      expect(fields).toEqual(expect.arrayContaining(['aboutData', 'aboutDataConnection']));
      expect(fields).not.toContain('aboutDataIds');
      // dt-core finds the held findings about an item with `aboutData: { some: { id: { eq } } }`.
      const where = (schema.getType('ExposureWhere') as GraphQLInputObjectType).getFields();
      expect(Object.keys((where.aboutData.type as GraphQLInputObjectType).getFields())).toContain('some');
      expect(Object.keys(where)).not.toContain('aboutDataIds');
    });

    it('lets no client input write the relation from either side, nor name the old list', () => {
      for (const name of ['ExposureCreateInput', 'ExposureUpdateInput', 'DataCreateInput', 'DataUpdateInput']) {
        const named = inputFields(name).filter((f) => ['aboutData', 'aboutDataIds', 'affectedBy'].includes(f));
        expect([name, named]).toEqual([name, []]);
      }
      // No nested create, connect, disconnect, update or delete input is generated for it; only filters.
      const inputs = Object.values(schema.getTypeMap()).filter((t) => t instanceof GraphQLInputObjectType).map((t) => t.name);
      const nested = inputs.filter((n) => n.startsWith('ExposureAboutData') && !/(Where|Filters|Aggregat|Sort)/.test(n));
      expect(nested).toEqual([]);
      // The filters are there: the check above looked at the right names.
      expect(inputs.some((n) => n.startsWith('ExposureAboutData'))).toBe(true);
      expect(Object.keys((schema.getType('Data') as any).getFields())).not.toContain('affectedBy');
    });
  });

  it('lets an update set the attributes, and nothing the install records', () => {
    const input = schema.getType('ModuleUpdateInput') as GraphQLInputObjectType;
    const fields = Object.keys(input.getFields());
    expect(fields).toContain('attributes');
    for (const name of RECORDED_BY_INSTALL) expect([name, fields.includes(name)]).toEqual([name, false]);
  });
});
