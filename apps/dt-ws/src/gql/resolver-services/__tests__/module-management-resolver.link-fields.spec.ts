import { ConfigService } from '@nestjs/config';
import { ModuleRegistryService } from '../../module-management-services/module-registry.service';
import { ModuleManagementService } from '../../module-management-services/module-management.service';
import { ModuleManagementResolverService } from '../module-management-resolver.service';

/** `linkFieldContributions` serves the registry's accepted link contributions as they are. */
describe('ModuleManagementResolverService: linkFieldContributions', () => {
  it('answers with the registry\'s list', async () => {
    const served = Object.freeze([{ prefix: 'example', contribution: { label: 'Example link' } }]);
    const registry = { getLinkFieldContributions: jest.fn(() => served) } as unknown as ModuleRegistryService;
    const config = { get: jest.fn(() => ({})) } as unknown as ConfigService;
    const service = new ModuleManagementResolverService(registry, {} as ModuleManagementService, config);

    const resolvers: any = service.getResolvers();
    expect(await resolvers.Query.linkFieldContributions()).toBe(served);
    expect(registry.getLinkFieldContributions).toHaveBeenCalledTimes(1);
  });
});
