/**
 * One small platform model for the dossier tests: a DMZ with a gateway, an internal zone with an app and a crown-jewel
 * database, a declared flow from the gateway to the app carrying customer data, and a hidden-edge flow from the
 * gateway to the database. Its exposures cover every disposition case.
 */

import type { ModelExposureList, ModelExposureRow, SplitModel } from '@dethernety/dt-core'

export const MODEL_ID = 'model-1'

export function splitModel(): SplitModel {
  return {
    manifest: { schemaVersion: '1', format: 'split', model: { id: MODEL_ID, name: 'Shop', defaultBoundaryId: 'root' } } as never,
    structure: {
      defaultBoundary: {
        id: 'root', name: 'Shop',
        boundaries: [
          {
            id: 'dmz', name: 'DMZ', classData: { id: 'cls-zone', name: 'Network Zone' }, controls: [{ id: 'ctl-waf' }],
            components: [{ id: 'gw', name: 'API gateway', type: 'PROCESS', positionX: 0, positionY: 0, classData: { id: 'cls-gw', name: 'API Gateway' }, controls: [{ id: 'ctl-b' }, { id: 'ctl-a' }] }],
          },
          {
            id: 'internal', name: 'Internal',
            components: [
              { id: 'app', name: 'Orders service', type: 'PROCESS', positionX: 0, positionY: 0, classData: { id: 'cls-app', name: 'Application Server' } },
              { id: 'db', name: 'Orders database', type: 'STORE', positionX: 0, positionY: 0, classData: { id: 'cls-db', name: 'Relational Database' }, crownJewel: true },
            ],
          },
        ],
      },
    } as never,
    dataFlows: [
      { id: 'f1', name: 'Orders API', source: { id: 'gw' }, target: { id: 'app' }, classData: { id: 'cls-https', name: 'HTTPS' }, dataItemIds: ['d1', 'd2'] },
      {
        id: 'he1', name: 'Hidden edge: gateway credentials', source: { id: 'gw' }, target: { id: 'db' },
        classData: { id: 'cls-he', name: 'Credential reuse', module: { id: 'mod-he', name: 'dethernety-hidden-edges' } },
      },
    ],
    dataItems: [
      { id: 'd1', name: 'Customer record', sensitivity: 'confidential' },
      { id: 'd2', name: 'Order', sensitivity: 'TBD' },
    ],
    attributes: {
      components: {
        gw: { elementId: 'gw', elementType: 'component', attributes: { monitoring_tools: ['Splunk', 'None', 'Datadog'], authentication_type: 'oauth2', internet_facing: true } },
        app: { elementId: 'app', elementType: 'component', attributes: { monitoring_tools: ['n/a'], encryption_at_rest: 'unknown' } },
      },
      dataFlows: {
        f1: { elementId: 'f1', elementType: 'dataFlow', attributes: { encryption_in_transit: 'TLS 1.3', authentication_type: '' } },
      },
    },
  }
}

const HIDDEN_EDGE_CLASS = { id: 'cls-he', name: 'Credential reuse', module: { id: 'mod-he', name: 'dethernety-hidden-edges' } }

/**
 * The model with its outside: the Internet and a partner, outside every zone. The Internet's declared flow enters at
 * the gateway; its flow to the partner stays outside; a hidden edge runs from it to the app.
 */
export function splitWithOutside(): SplitModel {
  const split = splitModel() as unknown as { structure: { defaultBoundary: { components?: unknown[] } }; dataFlows: unknown[] }
  split.structure.defaultBoundary.components = [
    { id: 'ext', name: 'Internet', type: 'EXTERNAL_ENTITY', positionX: 0, positionY: 0 },
    { id: 'partner', name: 'Partner', type: 'EXTERNAL_ENTITY', positionX: 0, positionY: 0 },
  ]
  split.dataFlows.push(
    { id: 'f0', name: 'Requests', source: { id: 'ext' }, target: { id: 'gw' } },
    { id: 'f8', name: 'Feed', source: { id: 'ext' }, target: { id: 'partner' } },
    { id: 'he2', name: 'Hidden edge: exposed service', source: { id: 'ext' }, target: { id: 'app' }, classData: HIDDEN_EDGE_CLASS },
  )
  return split as unknown as SplitModel
}

export function row(over: Partial<ModelExposureRow> & { id: string }): ModelExposureRow {
  return {
    name: `Exposure ${over.id}`,
    description: null,
    type: null,
    category: null,
    score: null,
    attackVector: null,
    createdBy: 'SYSTEM',
    authoredBy: null,
    dispositionKind: null,
    dispositionReason: null,
    dispositionedBy: null,
    dispositionedAt: null,
    dispositionStale: null,
    unresolvedReferences: null,
    lifecycle: 'pending',
    stale: false,
    attackIds: [],
    atlasIds: [],
    element: { id: 'gw', name: 'API gateway', kind: 'component', class: { id: 'cls-gw', name: 'API Gateway' } },
    ...over,
  }
}

const APP = { id: 'app', name: 'Orders service', kind: 'component' as const, class: { id: 'cls-app', name: 'Application Server' } }
const FLOW = { id: 'f1', name: 'Orders API', kind: 'dataFlow' as const, class: { id: 'cls-https', name: 'HTTPS' } }
const EDGE = { id: 'he1', name: 'Hidden edge: gateway credentials', kind: 'dataFlow' as const, class: { id: 'cls-he', name: 'Credential reuse' } }

/** Exposures for every case: pending, stale, a person's own, confirmed, disposed, superseded with its copy. */
export function exposureRows(): ModelExposureRow[] {
  return [
    row({ id: 'x-pend', name: 'Cleartext transport', attackIds: ['T1040', 'T1557.002'] }),
    row({ id: 'x-stale', name: 'Weak session', lifecycle: 'confirmed', dispositionKind: 'AFFIRMED', dispositionedBy: 'ana', stale: true, attackIds: ['T1539'] }),
    row({ id: 'x-user', name: 'Admin panel exposed', createdBy: 'USER', lifecycle: 'confirmed', attackIds: ['T1190'] }),
    row({ id: 'x-conf', name: 'Injection', lifecycle: 'confirmed', dispositionKind: 'AFFIRMED', dispositionedBy: 'ana', attackIds: ['T1190', 'T1059'] }),
    row({ id: 'x-fp', name: 'Default credentials', lifecycle: 'disposed', dispositionKind: 'FALSE_POSITIVE', attackIds: ['T1078'] }),
    row({ id: 'x-sup', name: 'Outdated TLS', lifecycle: 'disposed', dispositionKind: 'SUPERSEDED', element: APP, attackIds: ['T1557'] }),
    row({ id: 'x-copy', name: 'Outdated TLS (custom)', createdBy: 'USER', lifecycle: 'confirmed', description: "Narrowed. (custom of 'Outdated TLS')", element: APP, attackIds: ['T1557'] }),
    row({ id: 'x-flow', name: 'Unencrypted channel', element: FLOW, attackIds: ['T1040'] }),
    row({ id: 'x-edge', name: 'Credential reuse path', element: EDGE, attackIds: ['T1078'] }),
  ]
}

export function exposureList(rows: ModelExposureRow[] = exposureRows()): ModelExposureList {
  const elements = [
    { id: 'root', name: 'Shop', kind: 'securityBoundary' as const },
    { id: 'dmz', name: 'DMZ', kind: 'securityBoundary' as const },
    { id: 'internal', name: 'Internal', kind: 'securityBoundary' as const },
    { id: 'gw', name: 'API gateway', kind: 'component' as const },
    { id: 'app', name: 'Orders service', kind: 'component' as const },
    { id: 'db', name: 'Orders database', kind: 'component' as const },
    { id: 'f1', name: 'Orders API', kind: 'dataFlow' as const },
    { id: 'he1', name: 'Hidden edge: gateway credentials', kind: 'dataFlow' as const },
  ]
  const filed = new Set(rows.map((r) => r.element.id))
  return {
    modelId: MODEL_ID,
    modelName: 'Shop',
    rows,
    totals: { pending: 0, confirmed: 0, disposed: 0, stale: 0, user: 0, system: 0 },
    elements,
    elementsWithoutExposures: elements.filter((e) => !filed.has(e.id)),
  }
}
