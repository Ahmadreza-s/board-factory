/* Generated from engineering/contracts/engineering.schema.json. Do not edit. */

export type SchemaVersion = 1;
export type Id = string;
export type Revision = string;
export type Title = string;
export type Id1 = string;
export type Statement = string;
export type Unit = 'V' | 'A' | 'Ohm' | 'F' | 'Hz' | 'mm' | 's' | 'byte' | 'degC' | 'mm3' | '1';
export type Minimum = number | null;
export type Maximum = number | null;
export type Acceptance = 'native_check' | 'simulation' | 'build' | 'inspection' | 'physical_test';
export type TestIds = string[];
export type EvidenceIds = string[];
export type Requirements = Requirement[];
export type Id2 = string;
export type Title1 = string;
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
export type WidthMm = number;
export type HeightMm = number;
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
export type UartBaud = number;
export type SampleRateHz = number | null;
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
export type SkillId = 'stm32-reference-verify' | 'stm32-sensor-control';
export type TimeoutSeconds = number;
export type Prompt = string;
export type SupplyV = number | null;
export type AdcMinV = number | null;
export type AdcMaxV = number | null;
export type AdcChannels = number | null;
export type CutoffHz = number | null;
export type CutoffTolerancePct = number | null;
export type UartBaud1 = number | null;
export type WidthMm1 = number | null;
export type HeightMm1 = number | null;
export type SampleRateHz1 = number | null;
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
export type Id3 = string;
export type Title2 = string;
export type Text = string;
export type Id4 = string;
export type Status = 'queued' | 'running' | 'cancelling' | 'cancelled' | 'failed' | 'succeeded';
export type SkillId1 = string;
export type DesignId = string;
export type DesignRevision = string;
export type InputHash = string;
export type CreatedAt = string;
export type UpdatedAt = string;
export type Stage = string | null;
export type Error = string | null;
export type RunId = string;
export type AttemptId = string;
export type InputHash1 = string;
export type DesignRevision1 = string;
export type SkillVersion = string;
export type ToolchainSmokePassed = true;
export type NativeErrorsResolved = true;
export type EngineeringApproved = false;
export type NativeWarnings = number;
export type PhysicalTesting = 'pending';
export type OpenItems = string[];
export type CompletedAt = string;
export type EngineeringApproved1 = false;
export type Id5 = string;
export type Number1 = number;
export type Status1 = 'running' | 'abandoned' | 'cancelled' | 'failed' | 'succeeded';
export type WorkerId = string;
export type StartedAt = string;
export type FinishedAt = string | null;
export type InputHash2 = string;
export type Error1 = string | null;
export type Attempts = Attempt[];
export type Id6 = string;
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
export type InputHash3 = string;
export type ArtifactId = string;
export type Sha2561 = string;
export type ApprovedAt1 = string;
export type Sequence = number;
export type RunId1 = string;
export type AttemptId2 = string | null;
export type Kind1 = string;
export type Message = string;
export type CreatedAt1 = string;
export type Id7 = 'stm32-reference-verify' | 'stm32-sensor-control';
export type Version = string;
export type Title3 = string;
export type Description = string;
export type Handler = 'fixed-stm32-v1' | 'stm32-pilot-v1';
export type AllowedTools = string[];
export type Preconditions = string[];
export type Postconditions = string[];
export type MaxAttempts = number;
export type Status2 = 'ready' | 'needs_clarification' | 'unsupported';
export type RequestHash = string;
export type Profile = 'stm32-sensor-control-v1';
export type SupplyV1 = number;
export type AdcMinV1 = number;
export type AdcMaxV1 = number;
export type AdcChannels1 = number;
export type CutoffHz1 = number;
export type CutoffTolerancePct1 = number;
export type UartBaud2 = 9600 | 115200;
export type WidthMm2 = number;
export type HeightMm2 = number;
export type SampleRateHz2 = number;
export type SensorCurrentMa1 = number;
export type Field = string;
export type Value1 = string;
export type SourceId = string;
export type Excerpt = string;
export type Start = number;
export type End = number;
export type Facts = IntakeFact[];
export type Field1 = string;
export type Message1 = string;
export type Questions = IntakeQuestion[];
export type Unsupported = string[];
export type Decisions = string[];
export type InputHash4 = string;
export type DesignRevision2 = string;
export type Actions = string[];
export type InputHash5 = string;
export type Reviewer2 = string;
export type Brief = true;
export type Parts1 = true;
export type Changes = true;
export type Reviewer3 = string;
export type InputHash6 = string;
export type ArtifactId1 = string;
export type Sha2562 = string;
export type SchemaVersion1 = 1;
export type BoardKind = 'development_board' | 'custom_pcb';
export type DesignRevision3 = string;
export type FirmwareSha256 = string;
export type Target = 'STM32F030K6T6TR';
export type UnitSerial = string | null;
export type BoardName = string | null;
export type AssemblyRevision = string | null;
export type Operator = string | null;
export type RecordedAt = string | null;
export type Status3 = 'pending' | 'in_progress' | 'complete';
export type EngineeringApproved2 = false;
/**
 * @minItems 1
 */
export type Measurements = [BenchMeasurement, ...BenchMeasurement[]];
export type Id8 = string;
export type Description1 = string;
export type Unit1 = 'V' | 'A' | 'Ohm' | 'F' | 'Hz' | 'mm' | 's' | 'byte' | 'degC' | 'mm3' | '1';
export type Minimum1 = number | null;
export type Maximum1 = number | null;
export type Observed = number | null;
export type Status4 = 'pending' | 'passed' | 'failed';
export type InstrumentId = string | null;
export type EvidenceSha256 = string | null;
export type EvidencePath = string | null;
export type Channel = number;
export type RawLow = number | null;
export type RawHigh = number | null;
export type MeasuredLowMv = number | null;
export type MeasuredHighMv = number | null;
export type InstrumentId1 = string | null;
export type EvidenceSha2561 = string | null;
export type EvidencePath1 = string | null;
export type Calibrations = BenchCalibration[];
export type Notes = string[];
export type SchemaVersion2 = 1;
export type BoardKind1 = 'development_board' | 'custom_pcb';
export type UnitSerial1 = string;
export type DesignRevision4 = string;
export type FirmwareSha2561 = string;
export type Id9 = string;
export type Observed1 = number;
export type Unit2 = 'V' | 'A' | 'Ohm' | 'F' | 'Hz' | 'mm' | 's' | 'byte' | 'degC' | 'mm3' | '1';
export type InstrumentId2 = string;
export type Observations = BenchObservation[];
export type Channel1 = number;
export type RawLow1 = number;
export type RawHigh1 = number;
export type MeasuredLowMv1 = number;
export type MeasuredHighMv1 = number;
export type InstrumentId3 = string;
export type Calibrations1 = BenchCalibrationObservation[];
/**
 * @minItems 1
 */
export type RawFiles = [BenchRawFile, ...BenchRawFile[]];
export type Path1 = string;
export type Sha2563 = string;

export interface ContractBundle {
  design: EngineeringDesign;
  create: RunCreate;
  run: RunRecord;
  event: RunEvent;
  skill: SkillManifest;
  output: SkillOutput;
  prompt_request: PromptRequest;
  assessment: PromptAssessment;
  review_plan: RunReviewPlan;
  reviewed_create: ReviewedRunCreate;
  export_review_request: ExportReviewRequest;
  bench: BenchRecord;
  bench_evidence: BenchEvidenceManifest;
}
export interface EngineeringDesign {
  schema_version: SchemaVersion;
  id: Id;
  revision: Revision;
  title: Title;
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
  id: Id1;
  statement: Statement;
  unit: Unit;
  minimum: Minimum;
  maximum: Maximum;
  acceptance: Acceptance;
  test_ids: TestIds;
  evidence_ids: EvidenceIds;
}
export interface EvidenceSource {
  id: Id2;
  title: Title1;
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
  width_mm: WidthMm;
  height_mm: HeightMm;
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
  uart_baud: UartBaud;
  sample_rate_hz?: SampleRateHz;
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
export interface RunCreate {
  skill_id: SkillId;
  design: EngineeringDesign;
  timeout_seconds?: TimeoutSeconds;
  prompt_request?: PromptRequest | null;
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
  uart_baud?: UartBaud1;
  width_mm?: WidthMm1;
  height_mm?: HeightMm1;
  sample_rate_hz?: SampleRateHz1;
  sensor_current_ma?: SensorCurrentMa;
  pin_assignments?: PinAssignments;
}
export interface PinAssignments {
  [k: string]: string;
}
export interface SourceDocument {
  id: Id3;
  title: Title2;
  text: Text;
}
export interface RunRecord {
  id: Id4;
  status: Status;
  skill_id: SkillId1;
  design_id: DesignId;
  design_revision: DesignRevision;
  input_hash: InputHash;
  created_at: CreatedAt;
  updated_at: UpdatedAt;
  stage: Stage;
  error: Error;
  result: SkillOutput | null;
  engineering_approved: EngineeringApproved1;
  attempts: Attempts;
  artifacts: Artifacts;
  review?: RunReview | null;
}
export interface SkillOutput {
  run_id: RunId;
  attempt_id: AttemptId;
  input_hash: InputHash1;
  design_revision: DesignRevision1;
  skill_version: SkillVersion;
  toolchain_smoke_passed: ToolchainSmokePassed;
  native_errors_resolved: NativeErrorsResolved;
  engineering_approved: EngineeringApproved;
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
  id: Id5;
  number: Number1;
  status: Status1;
  worker_id: WorkerId;
  started_at: StartedAt;
  finished_at: FinishedAt;
  input_hash: InputHash2;
  error: Error1;
}
export interface Artifact {
  id: Id6;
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
  input_hash: InputHash3;
  artifact_id: ArtifactId;
  sha256: Sha2561;
  approved_at: ApprovedAt1;
}
export interface RunEvent {
  sequence: Sequence;
  run_id: RunId1;
  attempt_id: AttemptId2;
  kind: Kind1;
  message: Message;
  created_at: CreatedAt1;
}
export interface SkillManifest {
  id: Id7;
  version: Version;
  title: Title3;
  description: Description;
  handler: Handler;
  allowed_tools: AllowedTools;
  preconditions: Preconditions;
  postconditions: Postconditions;
  max_attempts: MaxAttempts;
}
export interface PromptAssessment {
  status: Status2;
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
  uart_baud: UartBaud2;
  width_mm: WidthMm2;
  height_mm: HeightMm2;
  sample_rate_hz: SampleRateHz2;
  sensor_current_ma: SensorCurrentMa1;
  pin_assignments: PinAssignments1;
}
export interface PinAssignments1 {
  [k: string]: string;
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
  message: Message1;
}
export interface RunReviewPlan {
  input_hash: InputHash4;
  design_revision: DesignRevision2;
  actions: Actions;
}
export interface ReviewedRunCreate {
  run: RunCreate;
  input_hash: InputHash5;
  reviewer: Reviewer2;
  brief: Brief;
  parts: Parts1;
  changes: Changes;
}
export interface ExportReviewRequest {
  reviewer: Reviewer3;
  input_hash: InputHash6;
  artifact_id: ArtifactId1;
  sha256: Sha2562;
}
export interface BenchRecord {
  schema_version: SchemaVersion1;
  board_kind: BoardKind;
  design_revision: DesignRevision3;
  firmware_sha256: FirmwareSha256;
  target: Target;
  unit_serial?: UnitSerial;
  board_name?: BoardName;
  assembly_revision?: AssemblyRevision;
  operator?: Operator;
  recorded_at?: RecordedAt;
  status?: Status3;
  engineering_approved?: EngineeringApproved2;
  measurements: Measurements;
  calibrations: Calibrations;
  notes: Notes;
}
export interface BenchMeasurement {
  id: Id8;
  description: Description1;
  unit: Unit1;
  minimum: Minimum1;
  maximum: Maximum1;
  observed?: Observed;
  status?: Status4;
  instrument_id?: InstrumentId;
  evidence_sha256?: EvidenceSha256;
  evidence_path?: EvidencePath;
}
export interface BenchCalibration {
  channel: Channel;
  raw_low?: RawLow;
  raw_high?: RawHigh;
  measured_low_mv?: MeasuredLowMv;
  measured_high_mv?: MeasuredHighMv;
  instrument_id?: InstrumentId1;
  evidence_sha256?: EvidenceSha2561;
  evidence_path?: EvidencePath1;
}
export interface BenchEvidenceManifest {
  schema_version: SchemaVersion2;
  identity: BenchEvidenceIdentity;
  observations: Observations;
  calibrations: Calibrations1;
  raw_files: RawFiles;
}
export interface BenchEvidenceIdentity {
  board_kind: BoardKind1;
  unit_serial: UnitSerial1;
  design_revision: DesignRevision4;
  firmware_sha256: FirmwareSha2561;
}
export interface BenchObservation {
  id: Id9;
  observed: Observed1;
  unit: Unit2;
  instrument_id: InstrumentId2;
}
export interface BenchCalibrationObservation {
  channel: Channel1;
  raw_low: RawLow1;
  raw_high: RawHigh1;
  measured_low_mv: MeasuredLowMv1;
  measured_high_mv: MeasuredHighMv1;
  instrument_id: InstrumentId3;
}
export interface BenchRawFile {
  path: Path1;
  sha256: Sha2563;
}
