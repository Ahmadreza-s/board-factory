/* Generated from engineering/contracts/lab.schema.json. Do not edit. */

export type Id = string;
export type Title = string;
export type Version = number;
/**
 * Project profile derived from source documents, independent of native assessment and run status.
 */
export type ProjectKind = 'board' | 'source_study' | 'reference_design';
export type CreatedAt = string;
export type UpdatedAt = string;
export type State =
  | 'draft'
  | 'needs_clarification'
  | 'unsupported'
  | 'ready'
  | 'queued'
  | 'running'
  | 'cancelling'
  | 'cancelled'
  | 'failed'
  | 'succeeded';
export type LatestRunId = string | null;
export type Prompt = string;
export type SupplyV = number | null;
export type AdcMinV = number | null;
export type AdcMaxV = number | null;
export type AdcChannels = number | null;
export type CutoffHz = number | null;
export type CutoffTolerancePct = number | null;
export type UartBaud = number | null;
export type WidthMm = number | null;
export type HeightMm = number | null;
export type SampleRateHz = number | null;
export type SensorCurrentMa = number | null;
/**
 * @maxItems 5
 */
export type Documents =
  | []
  | [SourceDocument]
  | [SourceDocument, SourceDocument]
  | [SourceDocument, SourceDocument, SourceDocument]
  | [SourceDocument, SourceDocument, SourceDocument, SourceDocument]
  | [SourceDocument, SourceDocument, SourceDocument, SourceDocument, SourceDocument];
export type Id1 = string;
export type Title1 = string;
export type Text = string;
export type Status = 'ready' | 'needs_clarification' | 'unsupported';
export type RequestHash = string;
export type Profile = 'stm32-sensor-control-v1';
export type SupplyV1 = number;
export type AdcMinV1 = number;
export type AdcMaxV1 = number;
export type AdcChannels1 = number;
export type CutoffHz1 = number;
export type CutoffTolerancePct1 = number;
export type UartBaud1 = 9600 | 115200;
export type WidthMm1 = number;
export type HeightMm1 = number;
export type SampleRateHz1 = number;
export type SensorCurrentMa1 = number;
export type SchemaVersion = 1;
export type Id2 = string;
export type Revision = string;
export type Title2 = string;
export type Id3 = string;
export type Statement = string;
export type Unit = 'V' | 'A' | 'Ohm' | 'F' | 'Hz' | 'mm' | 's' | 'byte' | 'degC' | 'mm3' | '1';
export type Minimum = number | null;
export type Maximum = number | null;
export type Acceptance = 'native_check' | 'simulation' | 'build' | 'inspection' | 'physical_test';
export type TestIds = string[];
export type EvidenceIds = string[];
export type Requirements = Requirement[];
export type Id4 = string;
export type Title3 = string;
export type Locator = string;
export type Revision1 = string;
export type Kind = 'source_fact' | 'assumption' | 'calculation' | 'measurement';
export type Sources = EvidenceSource[];
/**
 * @minItems 1
 */
export type Parts = [Part, ...Part[]];
export type Reference = string;
export type Value = string;
export type ManufacturerPartNumber = string | null;
export type Package = string | null;
export type Symbol = string | null;
export type Footprint = string;
export type LibraryRevision = string;
export type EvidenceIds1 = string[];
/**
 * @minItems 1
 */
export type Pins = [Pin, ...Pin[]];
export type Number = string;
export type Name = string;
export type ElectricalType =
  'input' | 'output' | 'bidirectional' | 'power' | 'passive' | 'unspecified';
export type Net = string | null;
export type NoConnect = boolean;
export type Name1 = string;
export type Domain = string | null;
/**
 * @minItems 1
 */
export type Terminals = [Terminal, ...Terminal[]];
export type Reference1 = string;
export type Pin1 = string;
export type Nets = Net1[];
export type Units = 'mm';
export type CoordinateSystem = 'board-lower-left-x-right-y-up';
export type XMm = number;
export type YMm = number;
export type WidthMm2 = number;
export type HeightMm2 = number;
export type ThicknessMm = number;
/**
 * @minItems 1
 */
export type CopperLayers = [string, ...string[]];
export type OutlineSource = string;
export type XMm1 = number;
export type YMm1 = number;
export type Reference2 = string;
export type DiameterMm = number;
export type MountingHoles = Hole[];
export type XMm2 = number;
export type YMm2 = number;
export type Reference3 = string;
export type RotationDeg = number;
export type Side = 'top' | 'bottom';
export type Placements = Placement[];
export type ClearanceMm = number;
export type CopperEdgeClearanceMm = number;
export type ComponentHeightAssumptionMm = number;
export type McuReference = string;
export type PartNumber = string;
export type Cpu = string;
export type FlashStart = number;
export type FlashBytes = number;
export type RamStart = number;
export type RamBytes = number;
export type ClockHz = number;
export type ClockSource = string;
export type UartBaud2 = number;
export type SampleRateHz2 = number | null;
export type ApplicationVersion = string | null;
export type Role = string;
export type Net2 = string;
export type Port = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G';
export type Pin2 = number;
export type AlternateFunction = number | null;
export type AdcChannel = number | null;
export type ActiveLow = boolean;
export type Signals = FirmwareSignal[];
export type Assumptions = string[];
export type Unknowns = string[];
export type Field = string;
export type Value1 = string;
export type SourceId = string;
export type Excerpt = string;
export type Start = number;
export type End = number;
export type Facts = IntakeFact[];
export type Field1 = string;
export type Message = string;
export type Questions = IntakeQuestion[];
export type Unsupported = string[];
export type Decisions = string[];
export type Id5 = string;
export type ProjectId = string;
export type Version1 = number;
export type InputHash = string | null;
export type DesignRevision = string | null;
export type Actions = string[];
export type TimeoutSeconds = number;
export type AssessmentStatus = 'ready' | 'needs_clarification' | 'unsupported';
export type RequestHash1 = string;
export type DesignRevision1 = string | null;
export type Role1 = 'requirements' | 'hardware' | 'verification';
export type Outcome = 'ready' | 'blocked' | 'planned' | 'skipped';
export type FocusIds = string[];
export type EvidenceId = string;
export type Observation = string;
export type Observations = AgentObservation[];
export type AgentReports = AgentReport[];
export type Facts1 = IntakeFact[];
export type Questions1 = IntakeQuestion[];
export type Unsupported1 = string[];
export type RecommendedChecks = string[];
export type Mode = 'local' | 'openai';
export type EngineeringApproved = false;
export type ExecutionAuthorized = false;
export type CreatedAt1 = string;
export type Id6 = string;
export type Status1 = 'queued' | 'running' | 'cancelling' | 'cancelled' | 'failed' | 'succeeded';
export type SkillId = string;
export type DesignId = string;
export type DesignRevision2 = string;
export type InputHash1 = string;
export type CreatedAt2 = string;
export type UpdatedAt1 = string;
export type Stage = string | null;
export type Error = string | null;
export type RunId = string;
export type AttemptId = string;
export type InputHash2 = string;
export type DesignRevision3 = string;
export type SkillVersion = string;
export type ToolchainSmokePassed = true;
export type NativeErrorsResolved = true;
export type EngineeringApproved1 = false;
export type NativeWarnings = number;
export type PhysicalTesting = 'pending';
export type OpenItems = string[];
export type CompletedAt = string;
export type EngineeringApproved2 = false;
export type Id7 = string;
export type Number1 = number;
export type Status2 = 'running' | 'abandoned' | 'cancelled' | 'failed' | 'succeeded';
export type WorkerId = string;
export type StartedAt = string;
export type FinishedAt = string | null;
export type InputHash3 = string;
export type Error1 = string | null;
export type Attempts = Attempt[];
export type Id8 = string;
export type AttemptId1 = string;
export type Path = string;
export type Bytes = number;
export type Sha256 = string;
export type MediaType = string;
export type ExportLocked = boolean;
export type Artifacts = Artifact[];
export type Reviewer = string;
export type ApprovedAt = string;
export type Reviewer1 = string;
export type InputHash4 = string;
export type ArtifactId = string;
export type Sha2561 = string;
export type ApprovedAt1 = string;
export type ProjectId1 = string;
export type ProjectVersion = number;
export type Runs = LabRun[];
export type Id9 = string;
export type Title4 = string;
export type Version2 = number;
/**
 * Project profile derived from source documents, independent of native assessment and run status.
 */
export type ProjectKind1 = 'board' | 'source_study' | 'reference_design';
export type CreatedAt3 = string;
export type UpdatedAt2 = string;
export type State1 =
  | 'draft'
  | 'needs_clarification'
  | 'unsupported'
  | 'ready'
  | 'queued'
  | 'running'
  | 'cancelling'
  | 'cancelled'
  | 'failed'
  | 'succeeded';
export type LatestRunId1 = string | null;
export type Title5 = string;
export type Title6 = string;
export type Version3 = number;
export type Id10 = string;
export type Name2 = string;
export type Summary = string;
/**
 * @minItems 1
 */
export type UseCases = [string, ...string[]];
/**
 * @minItems 1
 */
export type Constraints = [string, ...string[]];
/**
 * @minItems 1
 */
export type SupportedCapabilities = [string, ...string[]];
export type RequestHash2 = string;
export type DesignRevision4 = string;
export type SkillId1 = 'stm32-sensor-control';
export type Status3 = 'supported';
export type EngineeringApproved3 = false;
export type PhysicalTesting1 = 'pending';
export type Title7 = string | null;
export type ProjectId2 = string;
export type Version4 = number;
export type Title8 = string;
export type RequestHash3 = string;
export type CreatedAt4 = string;
export type Mode1 = 'local' | 'openai';
export type TimeoutSeconds1 = number;
export type Version5 = number;
export type InputHash5 = string;
export type Reviewer2 = string;
export type Brief = true;
export type Parts1 = true;
export type Changes = true;
export type TimeoutSeconds2 = number;
export type Sequence = number;
export type RunId1 = string;
export type AttemptId2 = string | null;
export type Kind1 = string;
export type Message1 = string;
export type CreatedAt5 = string;
export type Reviewer3 = string;
export type InputHash6 = string;
export type ArtifactId1 = string;
export type Sha2562 = string;
export type App = 'ONYXUN Electronics Lab';
export type Version6 = string;
export type Local = true;
export type Openai = boolean;
export type Mouser = boolean;
export type Mode2 = 'local';
export type WorkerConnected = boolean;
export type ToolsReady = boolean;
export type Id11 = string;
export type Label = string;
export type Available = boolean;
export type Tools = ToolCapability[];
export type Id12 = string;
export type Mcu = string;
export type PowerInputV = number;
export type AnalogChannels = number[];
export type MaxAnalogV = number;
export type Interfaces = string[];
export type Matlab = 'requires_license';
export type Altium = 'requires_windows_license';
export type PhysicalTesting2 = 'pending';
export type EngineeringApproved4 = false;
export type Id13 = 'knowledge' | 'semantic-retrieval' | 'ads' | 'ltspice' | 'chilaboard';
export type Label1 = string;
export type State2 =
  | 'available'
  | 'unconfigured'
  | 'configured_unverified'
  | 'requires_license'
  | 'native_trace_pending'
  | 'unavailable';
export type Scope = string;
export type Setup = string;
export type NativeVerified = false;
export type Integrations = IntegrationCapability[];
export type AuthenticationConfigured = boolean;
export type Id14 = 'stm32-reference-verify' | 'stm32-sensor-control';
export type Version7 = string;
export type Title9 = string;
export type Description = string;
export type Handler = 'fixed-stm32-v1' | 'stm32-pilot-v1';
export type AllowedTools = string[];
export type Preconditions = string[];
export type Postconditions = string[];
export type MaxAttempts = number;
export type Skills = SkillManifest[];
export type RunId2 = string;
export type DesignRevision5 = string;
export type PackageSha256 = string | null;
export type EngineeringApproved5 = false;
export type PhysicalTesting3 = 'pending';
/**
 * @minItems 5
 * @maxItems 5
 */
export type Roles = [Deliverable, Deliverable, Deliverable, Deliverable, Deliverable];
export type Id15 = 'design' | 'simulate' | 'schematic' | 'boq-bom' | 'test-debug';
export type Label2 = string;
export type Status4 = 'pending_run' | 'awaiting_approval' | 'available' | 'partial' | 'unavailable';
export type Detail = string;
export type DownloadPath = string | null;
export type Filename = string | null;
export type RunId3 = string;
export type ProjectId3 = string;
export type ProjectVersion1 = number;
export type DesignRevision6 = string;
export type Kind2 = 'schematic' | 'pcb' | 'pcb_back' | 'mechanical' | 'assembly';
export type Title10 = string;
export type Available1 = boolean;
export type DownloadPath1 = string | null;
export type Sha2563 = string | null;
export type Bytes1 = number | null;
export type MediaType1 = string | null;
export type InspectionOnly = true;
export type SchemaVersion1 = 1;
export type DesignRevision7 = string;
export type PreviewSha256 = string;
export type SchematicSha256 = string;
export type Paper = string;
/**
 * @minItems 4
 * @maxItems 4
 */
export type ViewBox = [number, number, number, number];
export type DefaultRegionId = string | null;
/**
 * @minItems 1
 * @maxItems 32
 */
export type Regions = [SchematicRegion, ...SchematicRegion[]];
export type Id16 = string;
export type Title11 = string;
/**
 * @minItems 4
 * @maxItems 4
 */
export type Bounds = [number, number, number, number];
/**
 * @maxItems 256
 */
export type References = string[];
export type RunId4 = string;
export type ProjectId4 = string;
export type ProjectVersion2 = number;
export type IndexSha256 = string;
export type Previews = LabPreview[];
export type SchemaVersion2 = 1;
export type DesignRevision8 = string;
export type PreviewSha2561 = string;
export type SchematicSha2561 = string;
export type Paper1 = string;
/**
 * @minItems 4
 * @maxItems 4
 */
export type ViewBox1 = [number, number, number, number];
export type DefaultRegionId1 = string | null;
/**
 * @minItems 1
 * @maxItems 32
 */
export type Regions1 = [SchematicRegion, ...SchematicRegion[]];

export interface LabContracts {
  project: Project;
  summary: ProjectSummary;
  create: ProjectCreate;
  revise: ProjectUpdate;
  template: ProjectTemplate;
  template_create: TemplateProjectCreate;
  revision: ProjectRevision;
  plan_request: PlanRequest;
  plan: LabPlan;
  run: LabRun;
  approval: RunApproval;
  event: RunEvent;
  export_review: ExportReviewRequest;
  capabilities: Capabilities;
  skills: Skills;
  deliverables: DeliverableList;
  previews: LabPreviews;
  schematic_layout: NativeSchematicLayout;
  schematic_regions: SchematicRegions;
}
export interface Project {
  id: Id;
  title: Title;
  version: Version;
  kind?: ProjectKind;
  created_at: CreatedAt;
  updated_at: UpdatedAt;
  state: State;
  latest_run_id: LatestRunId;
  request: PromptRequest;
  assessment: PromptAssessment | null;
  plan: LabPlan | null;
  runs: Runs;
}
export interface PromptRequest {
  prompt: Prompt;
  answers?: PromptAnswers;
  documents?: Documents;
}
export interface PromptAnswers {
  supply_v?: SupplyV;
  adc_min_v?: AdcMinV;
  adc_max_v?: AdcMaxV;
  adc_channels?: AdcChannels;
  cutoff_hz?: CutoffHz;
  cutoff_tolerance_pct?: CutoffTolerancePct;
  uart_baud?: UartBaud;
  width_mm?: WidthMm;
  height_mm?: HeightMm;
  sample_rate_hz?: SampleRateHz;
  sensor_current_ma?: SensorCurrentMa;
  pin_assignments?: PinAssignments;
}
export interface PinAssignments {
  [k: string]: string;
}
export interface SourceDocument {
  id: Id1;
  title: Title1;
  text: Text;
}
export interface PromptAssessment {
  status: Status;
  request_hash: RequestHash;
  spec: PilotSpec | null;
  design: EngineeringDesign | null;
  facts: Facts;
  questions: Questions;
  unsupported: Unsupported;
  decisions: Decisions;
}
export interface PilotSpec {
  profile?: Profile;
  supply_v: SupplyV1;
  adc_min_v: AdcMinV1;
  adc_max_v: AdcMaxV1;
  adc_channels: AdcChannels1;
  cutoff_hz: CutoffHz1;
  cutoff_tolerance_pct: CutoffTolerancePct1;
  uart_baud: UartBaud1;
  width_mm: WidthMm1;
  height_mm: HeightMm1;
  sample_rate_hz: SampleRateHz1;
  sensor_current_ma: SensorCurrentMa1;
  pin_assignments: PinAssignments1;
}
export interface PinAssignments1 {
  [k: string]: string;
}
export interface EngineeringDesign {
  schema_version: SchemaVersion;
  id: Id2;
  revision: Revision;
  title: Title2;
  requirements: Requirements;
  sources: Sources;
  parts: Parts;
  nets: Nets;
  geometry: Geometry;
  firmware: FirmwareContract;
  assumptions: Assumptions;
  unknowns: Unknowns;
}
export interface Requirement {
  id: Id3;
  statement: Statement;
  unit: Unit;
  minimum: Minimum;
  maximum: Maximum;
  acceptance: Acceptance;
  test_ids: TestIds;
  evidence_ids: EvidenceIds;
}
export interface EvidenceSource {
  id: Id4;
  title: Title3;
  locator: Locator;
  revision: Revision1;
  kind: Kind;
}
export interface Part {
  reference: Reference;
  value: Value;
  manufacturer_part_number: ManufacturerPartNumber;
  package: Package;
  symbol: Symbol;
  footprint: Footprint;
  library_revision: LibraryRevision;
  evidence_ids: EvidenceIds1;
  pins: Pins;
}
export interface Pin {
  number: Number;
  name: Name;
  electrical_type: ElectricalType;
  net: Net;
  no_connect: NoConnect;
}
export interface Net1 {
  name: Name1;
  domain: Domain;
  terminals: Terminals;
}
export interface Terminal {
  reference: Reference1;
  pin: Pin1;
}
export interface Geometry {
  units: Units;
  coordinate_system: CoordinateSystem;
  kicad_origin: Point;
  width_mm: WidthMm2;
  height_mm: HeightMm2;
  thickness_mm: ThicknessMm;
  copper_layers: CopperLayers;
  outline_source: OutlineSource;
  mounting_holes: MountingHoles;
  placements: Placements;
  clearance_mm: ClearanceMm;
  copper_edge_clearance_mm: CopperEdgeClearanceMm;
  component_height_assumption_mm: ComponentHeightAssumptionMm;
}
export interface Point {
  x_mm: XMm;
  y_mm: YMm;
}
export interface Hole {
  x_mm: XMm1;
  y_mm: YMm1;
  reference: Reference2;
  diameter_mm: DiameterMm;
}
export interface Placement {
  x_mm: XMm2;
  y_mm: YMm2;
  reference: Reference3;
  rotation_deg: RotationDeg;
  side: Side;
}
export interface FirmwareContract {
  mcu_reference: McuReference;
  part_number: PartNumber;
  cpu: Cpu;
  flash_start: FlashStart;
  flash_bytes: FlashBytes;
  ram_start: RamStart;
  ram_bytes: RamBytes;
  clock_hz: ClockHz;
  clock_source: ClockSource;
  uart_baud: UartBaud2;
  sample_rate_hz?: SampleRateHz2;
  application_version?: ApplicationVersion;
  signals: Signals;
}
export interface FirmwareSignal {
  role: Role;
  terminal: Terminal;
  net: Net2;
  port: Port;
  pin: Pin2;
  alternate_function: AlternateFunction;
  adc_channel: AdcChannel;
  active_low: ActiveLow;
}
export interface IntakeFact {
  field: Field;
  value: Value1;
  source_id: SourceId;
  excerpt: Excerpt;
  start: Start;
  end: End;
}
export interface IntakeQuestion {
  field: Field1;
  message: Message;
}
export interface LabPlan {
  id: Id5;
  project_id: ProjectId;
  version: Version1;
  input_hash: InputHash;
  design_revision: DesignRevision;
  actions: Actions;
  timeout_seconds?: TimeoutSeconds;
  assessment: PromptAssessment;
  agent_plan: EngineeringAgentPlan;
  created_at: CreatedAt1;
}
export interface EngineeringAgentPlan {
  assessment_status: AssessmentStatus;
  request_hash: RequestHash1;
  design_revision: DesignRevision1;
  agent_reports: AgentReports;
  facts: Facts1;
  questions: Questions1;
  unsupported: Unsupported1;
  recommended_checks: RecommendedChecks;
  mode: Mode;
  engineering_approved?: EngineeringApproved;
  execution_authorized?: ExecutionAuthorized;
}
export interface AgentReport {
  role: Role1;
  outcome: Outcome;
  focus_ids: FocusIds;
  observations: Observations;
}
export interface AgentObservation {
  evidence_id: EvidenceId;
  observation: Observation;
}
export interface LabRun {
  id: Id6;
  status: Status1;
  skill_id: SkillId;
  design_id: DesignId;
  design_revision: DesignRevision2;
  input_hash: InputHash1;
  created_at: CreatedAt2;
  updated_at: UpdatedAt1;
  stage: Stage;
  error: Error;
  result: SkillOutput | null;
  engineering_approved: EngineeringApproved2;
  attempts: Attempts;
  artifacts: Artifacts;
  review?: RunReview | null;
  project_id: ProjectId1;
  project_version: ProjectVersion;
}
export interface SkillOutput {
  run_id: RunId;
  attempt_id: AttemptId;
  input_hash: InputHash2;
  design_revision: DesignRevision3;
  skill_version: SkillVersion;
  toolchain_smoke_passed: ToolchainSmokePassed;
  native_errors_resolved: NativeErrorsResolved;
  engineering_approved: EngineeringApproved1;
  native_warnings: NativeWarnings;
  stages: Stages;
  physical_testing: PhysicalTesting;
  open_items: OpenItems;
  completed_at: CompletedAt;
}
export interface Stages {
  [k: string]: {
    [k: string]: unknown;
  };
}
export interface Attempt {
  id: Id7;
  number: Number1;
  status: Status2;
  worker_id: WorkerId;
  started_at: StartedAt;
  finished_at: FinishedAt;
  input_hash: InputHash3;
  error: Error1;
}
export interface Artifact {
  id: Id8;
  attempt_id: AttemptId1;
  path: Path;
  bytes: Bytes;
  sha256: Sha256;
  media_type: MediaType;
  export_locked?: ExportLocked;
}
export interface RunReview {
  reviewer: Reviewer;
  approved_at: ApprovedAt;
  export?: ExportReview | null;
}
export interface ExportReview {
  reviewer: Reviewer1;
  input_hash: InputHash4;
  artifact_id: ArtifactId;
  sha256: Sha2561;
  approved_at: ApprovedAt1;
}
export interface ProjectSummary {
  id: Id9;
  title: Title4;
  version: Version2;
  kind?: ProjectKind1;
  created_at: CreatedAt3;
  updated_at: UpdatedAt2;
  state: State1;
  latest_run_id: LatestRunId1;
}
export interface ProjectCreate {
  title: Title5;
  request: PromptRequest;
}
export interface ProjectUpdate {
  title: Title6;
  request: PromptRequest;
  version: Version3;
}
export interface ProjectTemplate {
  id: Id10;
  name: Name2;
  summary: Summary;
  use_cases: UseCases;
  constraints: Constraints;
  capabilities: SupportedCapabilities;
  request: PromptRequest;
  spec: PilotSpec;
  request_hash: RequestHash2;
  design_revision: DesignRevision4;
  skill_id?: SkillId1;
  status?: Status3;
  engineering_approved?: EngineeringApproved3;
  physical_testing?: PhysicalTesting1;
}
export interface TemplateProjectCreate {
  title?: Title7;
}
export interface ProjectRevision {
  project_id: ProjectId2;
  version: Version4;
  title: Title8;
  request: PromptRequest;
  request_hash: RequestHash3;
  created_at: CreatedAt4;
}
export interface PlanRequest {
  mode?: Mode1;
  timeout_seconds?: TimeoutSeconds1;
}
export interface RunApproval {
  version: Version5;
  input_hash: InputHash5;
  reviewer: Reviewer2;
  brief: Brief;
  parts: Parts1;
  changes: Changes;
  timeout_seconds?: TimeoutSeconds2;
}
export interface RunEvent {
  sequence: Sequence;
  run_id: RunId1;
  attempt_id: AttemptId2;
  kind: Kind1;
  message: Message1;
  created_at: CreatedAt5;
}
export interface ExportReviewRequest {
  reviewer: Reviewer3;
  input_hash: InputHash6;
  artifact_id: ArtifactId1;
  sha256: Sha2562;
}
export interface Capabilities {
  app?: App;
  version: Version6;
  planning: PlanningCapability;
  sourcing: SourcingCapability;
  execution: ExecutionCapability;
  profile: ProductProfile;
  delivery: DeliveryCapability;
  integrations: Integrations;
  authentication_configured: AuthenticationConfigured;
}
export interface PlanningCapability {
  local?: Local;
  openai: Openai;
}
export interface SourcingCapability {
  mouser: Mouser;
}
export interface ExecutionCapability {
  mode?: Mode2;
  worker_connected: WorkerConnected;
  tools_ready: ToolsReady;
  tools: Tools;
}
export interface ToolCapability {
  id: Id11;
  label: Label;
  available: Available;
}
export interface ProductProfile {
  id: Id12;
  mcu: Mcu;
  power_input_v: PowerInputV;
  analog_channels: AnalogChannels;
  max_analog_v: MaxAnalogV;
  interfaces: Interfaces;
}
export interface DeliveryCapability {
  matlab?: Matlab;
  altium?: Altium;
  physical_testing?: PhysicalTesting2;
  engineering_approved?: EngineeringApproved4;
}
export interface IntegrationCapability {
  id: Id13;
  label: Label1;
  state: State2;
  scope: Scope;
  setup: Setup;
  native_verified?: NativeVerified;
}
export interface SkillManifest {
  id: Id14;
  version: Version7;
  title: Title9;
  description: Description;
  handler: Handler;
  allowed_tools: AllowedTools;
  preconditions: Preconditions;
  postconditions: Postconditions;
  max_attempts: MaxAttempts;
}
export interface DeliverableList {
  run_id: RunId2;
  design_revision: DesignRevision5;
  package_sha256: PackageSha256;
  engineering_approved: EngineeringApproved5;
  physical_testing: PhysicalTesting3;
  roles: Roles;
}
export interface Deliverable {
  id: Id15;
  label: Label2;
  status: Status4;
  detail: Detail;
  download_path: DownloadPath;
  filename: Filename;
}
export interface LabPreviews {
  run_id: RunId3;
  project_id: ProjectId3;
  project_version: ProjectVersion1;
  design_revision: DesignRevision6;
  previews: Previews;
}
export interface LabPreview {
  kind: Kind2;
  title: Title10;
  available: Available1;
  download_path: DownloadPath1;
  sha256: Sha2563;
  bytes: Bytes1;
  media_type: MediaType1;
  inspection_only: InspectionOnly;
  regions?: SchematicRegions | null;
}
export interface SchematicRegions {
  schema_version?: SchemaVersion1;
  design_revision: DesignRevision7;
  preview_sha256: PreviewSha256;
  schematic_sha256: SchematicSha256;
  paper: Paper;
  view_box: ViewBox;
  default_region_id?: DefaultRegionId;
  regions: Regions;
  run_id: RunId4;
  project_id: ProjectId4;
  project_version: ProjectVersion2;
  index_sha256: IndexSha256;
}
export interface SchematicRegion {
  id: Id16;
  title: Title11;
  bounds: Bounds;
  references?: References;
}
export interface NativeSchematicLayout {
  schema_version?: SchemaVersion2;
  design_revision: DesignRevision8;
  preview_sha256: PreviewSha2561;
  schematic_sha256: SchematicSha2561;
  paper: Paper1;
  view_box: ViewBox1;
  default_region_id?: DefaultRegionId1;
  regions: Regions1;
}
