import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { CustomResolverModule } from '../../custom-resolver.module';
import { HELD_EVALUATION, NO_HELD_EVALUATION } from '../held-evaluation.port';
import { HeldEvaluationService } from '../held-evaluation.service';
import { ModuleRegistryService } from '../../module-management-services/module-registry.service';
import { ModuleManagementService } from '../../module-management-services/module-management.service';
import { SetInstantiationAttributesService } from '../set-instantiation-attributes.service';

/**
 * What a protection-fact write calls after it commits is the held evaluation itself: the module binds the port's token
 * to the service, once, and nothing still answers it with the no-op.
 */

const providersOf = (module: unknown): any[] => Reflect.getMetadata('providers', module as object) ?? [];

describe('the held-evaluation port', () => {
  it('is bound once, to the held evaluation service, in the resolver module', () => {
    const bindings = providersOf(CustomResolverModule).filter((p) => p && typeof p === 'object' && p.provide === HELD_EVALUATION);
    expect(bindings).toEqual([{ provide: HELD_EVALUATION, useExisting: HeldEvaluationService }]);
    expect(providersOf(CustomResolverModule)).toContain(HeldEvaluationService);
  });

  it('resolves to the same held evaluation service instance through the module\'s own binding', async () => {
    const binding = providersOf(CustomResolverModule).find((p) => p && typeof p === 'object' && p.provide === HELD_EVALUATION);
    const moduleRef = await Test.createTestingModule({
      providers: [
        HeldEvaluationService,
        binding,
        { provide: 'NEO4J_DRIVER', useValue: {} },
        { provide: ConfigService, useValue: { get: () => undefined } },
        { provide: ModuleRegistryService, useValue: { getModuleByName: () => undefined } },
        { provide: SetInstantiationAttributesService, useValue: { registerHeldEvaluation: () => undefined } },
        { provide: ModuleManagementService, useValue: { onModulesInstalled: () => undefined } },
      ],
    }).compile();
    const port = moduleRef.get(HELD_EVALUATION);
    expect(port).toBe(moduleRef.get(HeldEvaluationService));
    expect(port).not.toBe(NO_HELD_EVALUATION);
  });
});
