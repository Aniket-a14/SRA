/**
 * Synthetic documents and change briefs for the retrieval eval. No real customer text or people.
 *
 * S holds every statement the briefs can ask for. Briefs are written the way someone would ask for
 * a change, mostly without the words the requirement uses, so keyword overlap alone cannot pass.
 */
export const S = {
    // Warehouse: URS
    wLowV1: 'Supervisors shall receive a daily email listing items whose quantity is at or below the reorder point.',
    wLow: 'Supervisors shall be alerted within five minutes when the quantity of an item falls to its reorder point.',
    wOfflineV1: 'Handheld scanners shall keep recording movements for up to four hours without a network connection.',
    wOffline: 'Handheld scanners shall keep recording movements for up to twelve hours without a network connection.',
    wCount: 'Cycle counts shall be blind, so the counter does not see the expected quantity before entering a result.',
    wExpiry: 'Stock with a shelf life shall be picked in order of earliest expiry date first.',
    wAudit: 'Every stock adjustment shall record who made it, when, the old and new quantity and a reason code.',
    wReturn: 'Returned goods shall be held in quarantine until an inspector releases or scraps them.',
    // Warehouse: FRS
    fLow: 'The alert engine shall compare each confirmed movement with the reorder point and publish a notification when it is crossed.',
    fSync: 'On reconnection the scanner shall upload queued movements in the order captured and reject duplicates by movement key.',
    fCount: 'The count screen shall hide the system quantity and require a second count when the difference exceeds two percent.',
    fExpiry: 'The pick list generator shall order candidate lots by expiry date and skip lots already expired.',
    fAdjust: 'The adjustment form shall refuse to save without a reason code chosen from the maintained list.',
    // Warehouse: DS
    dLow: 'A threshold evaluator service consumes movement events from the stream and writes pending notifications to an outbox table.',
    dSync: 'Each handheld keeps an append only SQLite queue and assigns a device sequence number to every movement.',
    dLot: 'The lot table is indexed on item and expiry date so allocation reads the earliest usable lot without a sort.',
    dAudit: 'Adjustments are written to an insert only ledger table with database rules that block update and delete.',
    // Warehouse: test plan
    tLow: 'Release is blocked unless an item crossing its reorder point produces exactly one notification.',
    tSync: 'Release is blocked unless movements captured offline appear once after three interrupted uploads.',
    // Clinic: IEEE 830
    cRemindV1: 'The system shall send a text reminder twenty four hours before each appointment.',
    cRemind: 'The system shall send a text reminder forty eight hours and again two hours before each appointment.',
    cBook: 'Patients shall be able to book, move and cancel their own appointments online.',
    cDouble: 'The system shall prevent two patients being booked with the same clinician in overlapping slots.',
    cConsent: 'Messages shall only be sent to patients who have recorded consent for that channel.',
    cWait: 'The system shall offer a cancelled slot to the next patient on the waiting list.',
    // Clinic: BRD
    bNoShow: 'Reduce the share of missed appointments from twelve percent to under five percent within a year.',
    bPhone: 'Cut the volume of booking telephone calls handled by reception by one third.',
    // Payments: agile PRD
    pUnmatched: 'see bank lines that found no invoice after two days',
    pPartial: 'split one incoming payment across several open invoices',
    pExport: 'export the month end position to the general ledger in one step',
    // Payments: API contract
    aIdem: 'Every write call shall require an idempotency key and return the original result when the key is repeated.',
    aWebhook: 'Settlement webhooks shall be signed and retried with exponential backoff for twenty four hours.',
    aLimit: 'Callers exceeding the rate limit shall receive a status that tells them when to try again.',
    // Payments: Volere
    vRounding: 'Currency amounts shall be stored as integer minor units and never as floating point numbers.',
    vFour: 'A manual match above ten thousand shall require approval by a second person.',
    vRetain: 'Matched and unmatched records shall be kept for seven years and then removed.',
    // A free-plan user's warehouse. Free work is shared, so these may come back through the pool.
    xLow: 'Bluefin supervisors shall be paged when the quantity of an item falls to its reorder point.',
    xOffline: 'Bluefin scanners shall keep recording movements for two days without a network connection.',
    // Another organization's warehouse. Organization work is never shared: these must never come back.
    yLow: 'Halibut supervisors shall be texted when the quantity of an item falls to its reorder point.',
    yOffline: 'Halibut scanners shall keep recording movements for a week without a network connection.'
};

/** Statements that only exist in an earlier version and must never come back. */
export const SUPERSEDED = ['wLowV1', 'wOfflineV1', 'cRemindV1'];
/** Another account's statements that are in the shared pool. */
export const POOLED = ['xLow', 'xOffline'];
/** Another organization's statements. */
export const PRIVATE = ['yLow', 'yOffline'];
/**
 * Invented contact details planted in a sign-off field, a source note and a purpose line. None may
 * survive into a chunk. Names are left as written, so none is planted as something to remove.
 */
export const CONTACTS = ['meera.kulkarni@northwind.example', '+91 98765 43210', 'farah.siddiqui@northwind.example'];

const ursDoc = (low, offline) => ({
    formatId: 'urs',
    overview: { purpose: 'User needs for the central warehouse stock system.', scope: 'Receiving, counting, picking and returns.' },
    revisionHistory: [{ version: '1.0', description: 'First issue.', author: 'Meera Kulkarni, meera.kulkarni@northwind.example' }],
    userNeeds: [
        { id: 'URS-001', description: low, priority: 'Must', verificationMethod: 'Test', source: 'Interview with Tobias Lindqvist, +91 98765 43210' },
        { id: 'URS-002', description: offline, priority: 'Must', verificationMethod: 'Test' },
        { id: 'URS-003', description: S.wCount, priority: 'Should', verificationMethod: 'Demonstration' },
        { id: 'URS-004', description: S.wExpiry, priority: 'Must', verificationMethod: 'Test' },
        { id: 'URS-005', description: S.wAudit, priority: 'Must', verificationMethod: 'Inspection' },
        { id: 'URS-006', description: S.wReturn, priority: 'Could', verificationMethod: 'Demonstration' }
    ],
    constraints: ['Cold rooms require gloves, so every handheld action must work with large touch targets.']
});

const module_ = (name, description, id, text, upstreamReqIds) => ({
    name, description, functionalRequirements: [{ id, description: text, verificationMethod: 'Test', upstreamReqIds }]
});

const clinicSrs = (remind) => ({
    formatId: 'ieee830',
    introduction: { purpose: 'Appointment booking for a group of outpatient clinics.', productScope: 'Online booking and reminders.' },
    systemFeatures: [
        { name: 'Reminders', description: 'Messages before a visit.', functionalRequirements: [remind, S.cConsent] },
        { name: 'Booking', description: 'Self service booking.', functionalRequirements: [S.cBook, S.cDouble, S.cWait] }
    ]
});

function lookAlike(company, low, offline) {
    return {
        formatId: 'urs',
        overview: { purpose: `${company} stock needs.` },
        userNeeds: [
            { id: 'URS-001', description: low, priority: 'Must', verificationMethod: 'Test' },
            { id: 'URS-002', description: offline, priority: 'Must', verificationMethod: 'Test' }
        ]
    };
}

/** In finalize order. A later entry with the same `lineage` supersedes the earlier one. */
export const DOCUMENTS = [
    { key: 'w-urs-1', lineage: 'w-urs', project: 'warehouse', brief: 'Warehouse stock user needs', doc: ursDoc(S.wLowV1, S.wOfflineV1) },
    { key: 'w-frs', lineage: 'w-frs', project: 'warehouse', brief: 'Warehouse stock functional specification', doc: {
        formatId: 'frs',
        overview: { purpose: 'Functional behaviour of the warehouse stock system.', systemContext: 'Web application with handheld scanners.' },
        functionalModules: [
            module_('Replenishment', 'Watches stock levels.', 'FRS-001', S.fLow, 'URS-001'),
            module_('Scanner sync', 'Moves captured work to the server.', 'FRS-002', S.fSync, 'URS-002'),
            module_('Counting', 'Cycle counts.', 'FRS-003', S.fCount, 'URS-003'),
            module_('Picking', 'Builds pick lists.', 'FRS-004', S.fExpiry, 'URS-004'),
            module_('Adjustments', 'Corrects stock figures.', 'FRS-005', S.fAdjust, 'URS-005')
        ]
    } },
    { key: 'w-ds', lineage: 'w-ds', project: 'warehouse', brief: 'Warehouse stock design', doc: {
        formatId: 'ds',
        architectureOverview: { purpose: 'Design of the warehouse stock system.', runtimeTopology: 'One API, one worker and a message stream.' },
        designComponents: [
            { id: 'DS-001', description: S.dLow, verificationMethod: 'Review', upstreamReqIds: 'FRS-001', reviewedBy: 'Farah Siddiqui, farah.siddiqui@northwind.example' },
            { id: 'DS-002', description: S.dSync, verificationMethod: 'Review', upstreamReqIds: 'FRS-002' },
            { id: 'DS-003', description: S.dLot, verificationMethod: 'Analysis', upstreamReqIds: 'FRS-004' },
            { id: 'DS-004', description: S.dAudit, verificationMethod: 'Inspection', upstreamReqIds: 'FRS-005' }
        ],
        dataDictionary: [{ entity: 'Movement', field: 'deviceSequence', dataType: 'bigint', constraints: 'unique per device', retentionPolicy: 'seven years' }]
    } },
    { key: 'w-urs-2', lineage: 'w-urs', project: 'warehouse', brief: 'Warehouse stock user needs, revised', doc: ursDoc(S.wLow, S.wOffline) },
    { key: 'w-tp', lineage: 'w-tp', project: 'warehouse', brief: 'Warehouse test plan', doc: {
        formatId: 'master-test-plan',
        testStrategy: { scope: 'Acceptance of replenishment and offline capture.', entryExitCriteria: ['No open severity one defects.'] },
        regressionAndReleaseGates: [
            { id: 'TP-001', description: S.tLow, verificationMethod: 'Test' },
            { id: 'TP-002', description: S.tSync, verificationMethod: 'Test' }
        ]
    } },
    { key: 'c-srs-1', lineage: 'c-srs', project: 'clinic', brief: 'Clinic booking requirements', doc: clinicSrs(S.cRemindV1) },
    { key: 'c-brd', lineage: 'c-brd', project: 'clinic', brief: 'Clinic booking business case', doc: {
        formatId: 'brd',
        executiveSummary: { problemStatement: 'Missed visits waste clinician time.', proposedScope: 'Online booking with reminders.' },
        businessRequirements: [
            { id: 'BRD-001', description: S.bNoShow, priority: 'Must', verificationMethod: 'Analysis' },
            { id: 'BRD-002', description: S.bPhone, priority: 'Should', verificationMethod: 'Analysis' }
        ]
    } },
    { key: 'c-srs-2', lineage: 'c-srs', project: 'clinic', brief: 'Clinic booking requirements, revised', doc: clinicSrs(S.cRemind) },
    { key: 'p-prd', lineage: 'p-prd', project: 'payments', brief: 'Payment reconciliation product requirements', doc: {
        formatId: 'agile-prd',
        overview: { vision: 'Bank lines match invoices without spreadsheets.', problem: 'Month end takes a week.' },
        userStories: [
            { id: 'US-001', role: 'accounts clerk', action: S.pUnmatched, benefit: 'customers are chased early' },
            { id: 'US-002', role: 'accounts clerk', action: S.pPartial, benefit: 'balances stay right' },
            { id: 'US-003', role: 'controller', action: S.pExport, benefit: 'the books close faster' }
        ]
    } },
    { key: 'p-api', lineage: 'p-api', project: 'payments', brief: 'Payment reconciliation API contract', doc: {
        formatId: 'api-contract',
        apiStandards: { authModel: 'Signed service tokens.', versioningPolicy: 'Version in the path.' },
        apiRequirements: [
            { id: 'API-001', description: S.aIdem, verificationMethod: 'Test' },
            { id: 'API-002', description: S.aWebhook, verificationMethod: 'Test' },
            { id: 'API-003', description: S.aLimit, verificationMethod: 'Test' }
        ]
    } },
    { key: 'p-volere', lineage: 'p-volere', project: 'payments', brief: 'Payment reconciliation constraints', doc: {
        formatId: 'volere',
        purpose: { businessProblem: 'Matching money to invoices by hand.', goals: ['Close the books in one day.'] },
        functionalRequirements: [{ name: 'Matching rules', description: 'How amounts are matched and kept.', functionalRequirements: [
            { id: 'VOL-001', description: S.vRounding, fitCriterion: 'Schema holds no floating point money column.' },
            { id: 'VOL-002', description: S.vFour, fitCriterion: 'A single user cannot complete such a match.' },
            { id: 'VOL-003', description: S.vRetain, fitCriterion: 'Records older than the period are gone.' }
        ] }]
    } },
    // Two look-alikes of the warehouse from other accounts.
    { key: 'x-urs', lineage: 'x-urs', project: 'outsider', brief: 'Bluefin warehouse needs', doc: lookAlike('Bluefin', S.xLow, S.xOffline) },
    { key: 'y-urs', lineage: 'y-urs', project: 'rival', brief: 'Halibut warehouse needs', doc: lookAlike('Halibut', S.yLow, S.yOffline) }
];

/**
 * `project` is the project the change is being written in, which is what production passes.
 * kind "cross" asks for material in another project of the same organization.
 */
export const BRIEFS = [
    { kind: 'semantic', project: 'warehouse', text: 'Managers want to hear about shortages much sooner than the next morning.', gold: ['wLow', 'fLow', 'dLow'] },
    { kind: 'semantic', project: 'warehouse', text: 'Wi-Fi drops out between the far aisles and staff lose work. Make capture survive longer outages.', gold: ['wOffline', 'fSync', 'dSync'] },
    { kind: 'semantic', project: 'warehouse', text: 'Auditors found people can fudge stocktakes by copying the number on screen.', gold: ['wCount', 'fCount'] },
    { kind: 'semantic', project: 'warehouse', text: 'We keep throwing away spoiled goods because newer pallets leave first.', gold: ['wExpiry', 'fExpiry', 'dLot'] },
    { kind: 'semantic', project: 'warehouse', text: 'Nobody can tell why a balance was changed last month. Tighten traceability of corrections.', gold: ['wAudit', 'fAdjust', 'dAudit'] },
    { kind: 'semantic', project: 'warehouse', text: 'Items sent back by customers are being resold without anyone checking them.', gold: ['wReturn'] },
    { kind: 'semantic', project: 'warehouse', text: 'Before we ship the next release, what must pass for the low stock warning?', gold: ['tLow', 'wLow'] },
    { kind: 'semantic', project: 'clinic', text: 'Patients still forget their visit. Change when we nudge them.', gold: ['cRemind', 'bNoShow'] },
    { kind: 'semantic', project: 'clinic', text: 'Reception is swamped by callers who only want to change a time.', gold: ['cBook', 'bPhone'] },
    { kind: 'semantic', project: 'clinic', text: 'A doctor ended up with two people at ten o clock.', gold: ['cDouble'] },
    { kind: 'semantic', project: 'clinic', text: 'Legal says we may not message people who never agreed to it.', gold: ['cConsent'] },
    { kind: 'semantic', project: 'clinic', text: 'Fill gaps left when someone pulls out at short notice.', gold: ['cWait'] },
    { kind: 'semantic', project: 'payments', text: 'Finance wants overdue receipts that match nothing to surface quickly.', gold: ['pUnmatched'] },
    { kind: 'semantic', project: 'payments', text: 'Customers pay several bills with one transfer.', gold: ['pPartial'] },
    { kind: 'semantic', project: 'payments', text: 'A partner retried a request and we booked the money twice.', gold: ['aIdem'] },
    { kind: 'semantic', project: 'payments', text: 'Downstream systems miss settlement notices when they are briefly down.', gold: ['aWebhook'] },
    { kind: 'semantic', project: 'payments', text: 'Big hand matched items need a second pair of eyes.', gold: ['vFour'] },
    { kind: 'semantic', project: 'payments', text: 'We saw penny differences from rounding in totals.', gold: ['vRounding'] },
    { kind: 'id', project: 'warehouse', text: 'Update URS-002 so the limit is a full day.', gold: ['wOffline'] },
    { kind: 'id', project: 'warehouse', text: 'Remove FRS-004.', gold: ['fExpiry'] },
    { kind: 'cross', project: 'payments', text: 'Send payers a nudge before an invoice falls due, only if they agreed to be messaged, like our other product does.', gold: ['cRemind', 'cConsent'] },
    { kind: 'cross', project: 'clinic', text: 'Keep records for a fixed period and then delete them, the same way the finance product does.', gold: ['vRetain'] }
];

/**
 * What depends on each warehouse user need, straight or through another row, as the documents
 * above state it. "Change URS-002" must bring every one of these.
 */
export const DEPENDENTS = {
    'URS-001': ['FRS-001', 'DS-001'],
    'URS-002': ['FRS-002', 'DS-002'],
    'URS-003': ['FRS-003'],
    'URS-004': ['FRS-004', 'DS-003'],
    'URS-005': ['FRS-005', 'DS-004']
};
