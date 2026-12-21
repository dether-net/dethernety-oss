import { DtFileOpaModule } from '@dethernety/dt-module';
import * as path from 'path';

/**
 * Test only: a file-based module with one data class carrying held rules and one flow class with a rule of its own,
 * for exercising held evaluation in a dedicated test model. Its class data sits beside the compiled module.
 */
class HeldRulesTestModule extends DtFileOpaModule {
  constructor(driver: any, logger: any) {
    super(path.resolve(__dirname, 'data'), 'held-rules-test', driver, logger);
  }
}

export default HeldRulesTestModule;
