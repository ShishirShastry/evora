import type { KiwiObject, KiwiValue } from './kiwi';

/**
 * Fields added to the schema `.fig` files are written with (figSchema.ts),
 * for prototypes, changes made inside instances, component properties,
 * constraints and guides. As there, every name, type and number is Figma's
 * own: a field Figma's schema does not have must
 * never be added, or a reader that uses Figma's own schema could not read
 * the file. `src/fig-fields.test.ts` checks each of them against the schema
 * inside a file Figma made.
 */

/** A field of a message: the message, the field's name, and its line in the schema. */
type FieldLine = readonly [message: string, name: string, line: string];

const FIELDS: readonly FieldLine[] = [
  // Constraints, smoothed corners and guides.
  ['NodeChange', 'horizontalConstraint', 'ConstraintType horizontalConstraint = 28'],
  ['NodeChange', 'verticalConstraint', 'ConstraintType verticalConstraint = 37'],
  ['NodeChange', 'cornerSmoothing', 'float cornerSmoothing = 160'],
  ['NodeChange', 'guides', 'Guide[] guides = 138'],
  // Prototypes.
  ['NodeChange', 'prototypeInteractions', 'PrototypeInteraction[] prototypeInteractions = 226'],
  ['NodeChange', 'prototypeStartingPoint', 'PrototypeStartingPoint prototypeStartingPoint = 249'],
  ['NodeChange', 'scrollDirection', 'ScrollDirection scrollDirection = 159'],
  ['NodeChange', 'scrollBehavior', 'ScrollBehavior scrollBehavior = 186'],
  ['NodeChange', 'overlayPositionType', 'OverlayPositionType overlayPositionType = 198'],
  ['NodeChange', 'overlayBackgroundInteraction', 'OverlayBackgroundInteraction overlayBackgroundInteraction = 200'],
  ['NodeChange', 'overlayBackgroundAppearance', 'OverlayBackgroundAppearance overlayBackgroundAppearance = 201'],
  // Changes made inside instances, and component properties.
  ['NodeChange', 'guidPath', 'GUIDPath guidPath = 111'],
  ['NodeChange', 'overriddenSymbolID', 'GUID overriddenSymbolID = 143'],
  ['NodeChange', 'overrideKey', 'GUID overrideKey = 213'],
  ['NodeChange', 'stateGroupPropertyValueOrders', 'StateGroupPropertyValueOrder[] stateGroupPropertyValueOrders = 238'],
  ['NodeChange', 'componentPropDefs', 'ComponentPropDef[] componentPropDefs = 266'],
  ['NodeChange', 'componentPropRefs', 'ComponentPropRef[] componentPropRefs = 267'],
  ['NodeChange', 'componentPropAssignments', 'ComponentPropAssignment[] componentPropAssignments = 268'],
  ['NodeChange', 'parameterConsumptionMap', 'VariableDataMap parameterConsumptionMap = 445'],
  ['NodeChange', 'isSlot', 'bool isSlot = 463'],
  ['NodeChange', 'variantPropSpecs', 'VariantPropSpec[] variantPropSpecs = 483'],
  ['NodeChange', 'isSlotContent', 'bool isSlotContent = 495'],
  ['SymbolData', 'symbolOverrides', 'NodeChange[] symbolOverrides = 2'],
  ['SymbolData', 'uniformScaleFactor', 'float uniformScaleFactor = 3'],
  // Links to variables inside shadows, blurs, layout grids and gradients.
  ['Effect', 'radiusVar', 'VariableData radiusVar = 9'],
  ['Effect', 'colorVar', 'VariableData colorVar = 10'],
  ['Effect', 'spreadVar', 'VariableData spreadVar = 11'],
  ['Effect', 'xVar', 'VariableData xVar = 12'],
  ['Effect', 'yVar', 'VariableData yVar = 13'],
  ['LayoutGrid', 'numSectionsVar', 'VariableData numSectionsVar = 10'],
  ['LayoutGrid', 'offsetVar', 'VariableData offsetVar = 11'],
  ['LayoutGrid', 'sectionSizeVar', 'VariableData sectionSizeVar = 12'],
  ['LayoutGrid', 'gutterSizeVar', 'VariableData gutterSizeVar = 13'],
  ['Paint', 'stopsVar', 'ColorStopVar[] stopsVar = 23'],
  ['VariableAnyValue', 'expressionValue', 'Expression expressionValue = 6'],
  ['VariableAnyValue', 'symbolIdValue', 'SymbolId symbolIdValue = 8'],
  ['VariableAnyValue', 'propRefValue', 'PropRefValue propRefValue = 13'],
  ['VariableAnyValue', 'slotContentIdValue', 'SlotContentId slotContentIdValue = 18'],
];

const DEFINITIONS: readonly string[] = [
  'message ColorStopVar { Color color = 1; VariableData colorVar = 2; float position = 3; }',
  'enum ConstraintType { MIN = 0; CENTER = 1; MAX = 2; STRETCH = 3; SCALE = 4; FIXED_MIN = 5; FIXED_MAX = 6; }',
  'message Guide { Axis axis = 1; float offset = 2; GUID guid = 3; }',
  'enum InteractionType { ON_CLICK = 0; AFTER_TIMEOUT = 1; MOUSE_IN = 2; MOUSE_OUT = 3; ON_HOVER = 4; MOUSE_DOWN = 5; MOUSE_UP = 6; ON_PRESS = 7; NONE = 8; DRAG = 9; ON_KEY_DOWN = 10; ON_VOICE = 11; ON_MEDIA_HIT = 12; ON_MEDIA_END = 13; MOUSE_ENTER = 14; MOUSE_LEAVE = 15; }',
  'enum TransitionType { INSTANT_TRANSITION = 0; DISSOLVE = 1; FADE = 2; SLIDE_FROM_LEFT = 3; SLIDE_FROM_RIGHT = 4; SLIDE_FROM_TOP = 5; SLIDE_FROM_BOTTOM = 6; PUSH_FROM_LEFT = 7; PUSH_FROM_RIGHT = 8; PUSH_FROM_TOP = 9; PUSH_FROM_BOTTOM = 10; MOVE_FROM_LEFT = 11; MOVE_FROM_RIGHT = 12; MOVE_FROM_TOP = 13; MOVE_FROM_BOTTOM = 14; SLIDE_OUT_TO_LEFT = 15; SLIDE_OUT_TO_RIGHT = 16; SLIDE_OUT_TO_TOP = 17; SLIDE_OUT_TO_BOTTOM = 18; MOVE_OUT_TO_LEFT = 19; MOVE_OUT_TO_RIGHT = 20; MOVE_OUT_TO_TOP = 21; MOVE_OUT_TO_BOTTOM = 22; MAGIC_MOVE = 23; SMART_ANIMATE = 24; SCROLL_ANIMATE = 25; }',
  'enum EasingType { IN_CUBIC = 0; OUT_CUBIC = 1; INOUT_CUBIC = 2; LINEAR = 3; IN_BACK_CUBIC = 4; OUT_BACK_CUBIC = 5; INOUT_BACK_CUBIC = 6; CUSTOM_CUBIC = 7; SPRING = 8; GENTLE_SPRING = 9; CUSTOM_SPRING = 10; SPRING_PRESET_ONE = 11; SPRING_PRESET_TWO = 12; SPRING_PRESET_THREE = 13; HOLD = 14; EASE_IN = 15; }',
  'enum NavigationType { NAVIGATE = 0; OVERLAY = 1; SWAP = 2; SWAP_STATE = 3; SCROLL_TO = 4; }',
  'enum ConnectionType { NONE = 0; INTERNAL_NODE = 1; URL = 2; BACK = 3; CLOSE = 4; SET_VARIABLE = 5; UPDATE_MEDIA_RUNTIME = 6; CONDITIONAL = 7; SET_VARIABLE_MODE = 8; OBJECT_ANIMATION = 9; }',
  'enum MediaAction { PLAY = 0; PAUSE = 1; TOGGLE_PLAY_PAUSE = 2; MUTE = 3; UNMUTE = 4; TOGGLE_MUTE_UNMUTE = 5; SKIP_FORWARD = 6; SKIP_BACKWARD = 7; SKIP_TO = 8; SET_PLAYBACK_RATE = 9; }',
  'enum TriggerDevice { KEYBOARD = 0; UNKNOWN_CONTROLLER = 1; XBOX_ONE = 2; PS4 = 3; SWITCH_PRO = 4; }',
  'message KeyTrigger { int[] keyCodes = 1; TriggerDevice triggerDevice = 2; }',
  'message PrototypeInteraction { GUID id = 1; PrototypeEvent event = 2; PrototypeAction[] actions = 3; bool isDeleted = 4; int stateManagementVersion = 5; }',
  'message PrototypeEvent { InteractionType interactionType = 1; KeyTrigger keyTrigger = 4; float transitionTimeout = 6; float mediaHitTime = 7; }',
  'message PrototypeAction { GUID transitionNodeID = 1; TransitionType transitionType = 2; float transitionDuration = 3; EasingType easingType = 4; bool transitionShouldSmartAnimate = 6; ConnectionType connectionType = 7; string connectionURL = 8; Vector overlayRelativePosition = 9; NavigationType navigationType = 10; bool transitionPreserveScroll = 11; float[] easingFunction = 12; MediaAction mediaAction = 16; bool openUrlInNewTab = 18; PrototypeVariableTarget targetVariable = 19; VariableData targetVariableData = 20; float mediaSkipToTime = 21; float mediaSkipByAmount = 22; ConditionalActions[] conditionalActions = 24; bool transitionResetScrollPosition = 25; bool transitionResetInteractiveComponents = 26; VariableSetID targetVariableSetID = 27; GUID targetVariableModeID = 28; }',
  'message PrototypeVariableTarget { VariableID id = 1; }',
  'message ConditionalActions { PrototypeAction[] actions = 1; VariableData condition = 2; }',
  'message PrototypeStartingPoint { string name = 1; string description = 2; string position = 3; }',
  'enum ScrollDirection { NONE = 0; HORIZONTAL = 1; VERTICAL = 2; BOTH = 3; }',
  'enum ScrollBehavior { SCROLLS = 0; FIXED_WHEN_CHILD_OF_SCROLLING_FRAME = 1; STICKY_SCROLLS = 2; }',
  'enum OverlayPositionType { CENTER = 0; TOP_LEFT = 1; TOP_CENTER = 2; TOP_RIGHT = 3; BOTTOM_LEFT = 4; BOTTOM_CENTER = 5; BOTTOM_RIGHT = 6; MANUAL = 7; }',
  'enum OverlayBackgroundInteraction { NONE = 0; CLOSE_ON_CLICK_OUTSIDE = 1; }',
  'enum OverlayBackgroundType { NONE = 0; SOLID_COLOR = 1; }',
  'message OverlayBackgroundAppearance { OverlayBackgroundType backgroundType = 1; Color backgroundColor = 2; }',
  'enum ExpressionFunction { ADDITION = 0; SUBTRACTION = 1; RESOLVE_VARIANT = 2; MULTIPLY = 3; DIVIDE = 4; EQUALS = 5; NOT_EQUAL = 6; LESS_THAN = 7; LESS_THAN_OR_EQUAL = 8; GREATER_THAN = 9; GREATER_THAN_OR_EQUAL = 10; AND = 11; OR = 12; NOT = 13; STRINGIFY = 14; TERNARY = 15; VAR_MODE_LOOKUP = 16; NEGATE = 17; IS_TRUTHY = 18; KEYFRAME = 19; }',
  'message Expression { ExpressionFunction expressionFunction = 1; VariableData[] expressionArguments = 2; }',
  'message SymbolId { GUID guid = 1; }',
  'message PropRefValue { GUID defId = 1; }',
  'message SlotContentId { GUID guid = 1; }',
  'message GUIDPath { GUID[] guids = 1; }',
  'enum ComponentPropType { BOOL = 0; TEXT = 1; COLOR = 2; INSTANCE_SWAP = 3; VARIANT = 4; NUMBER = 5; IMAGE = 6; SLOT = 7; }',
  'enum ComponentPropNodeField { VISIBLE = 0; TEXT_DATA = 1; OVERRIDDEN_SYMBOL_ID = 2; INHERIT_FILL_STYLE_ID = 3; SLOT_CONTENT_ID = 4; }',
  'message ComponentPropValue { bool boolValue = 1; TextData textValue = 2; GUID guidValue = 3; }',
  'message ComponentPropDef { GUID id = 1; string name = 2; ComponentPropValue initialValue = 3; string sortPosition = 4; GUID parentPropDefId = 5; ComponentPropType type = 6; VariableData varValue = 9; string description = 11; SlotPropConfig slotPropConfig = 12; }',
  'message SlotPropConfig { uint minChildren = 3; uint maxChildren = 4; bool allowPreferredValuesOnly = 5; }',
  'message ComponentPropRef { GUID defID = 2; ComponentPropNodeField componentPropNodeField = 4; bool isDeleted = 5; }',
  'message ComponentPropAssignment { GUID defID = 1; ComponentPropValue value = 2; VariableData varValue = 3; }',
  'message StateGroupPropertyValueOrder { string property = 1; string[] values = 2; }',
  'message VariantPropSpec { GUID propDefId = 1; string value = 2; }',
];

/** Adds fields and definitions to a schema's text, each only when it is not there yet. */
export function withFields(schema: string, fields: readonly FieldLine[], definitions: readonly string[]): string {
  let out = schema;
  for (const [message, name, line] of fields) {
    out = out.replace(new RegExp(`(message ${message} \\{)([^}]*)\\}`), (whole, head: string, body: string) => (new RegExp(`\\b${name}\\s*=`).test(body) ? whole : `${head}${body.trimEnd()} ${line}; }`));
  }
  for (const definition of definitions) if (!out.includes(definition.slice(0, definition.indexOf('{') + 1))) out = `${out.trimEnd()}\n${definition}\n`;
  return out;
}

/** The schema given, with the fields of this module. */
export const figFieldsSchema = (schema: string): string => withFields(schema, FIELDS, DEFINITIONS);

// ------------------------------------------------------------------ helpers for reading decoded data

export const obj = (value: KiwiValue | undefined): KiwiObject => (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Uint8Array) ? (value as KiwiObject) : {});
export const list = (value: KiwiValue | undefined): KiwiValue[] => (Array.isArray(value) ? value : []);
export const num = (value: KiwiValue | undefined, fallback = 0): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
export const str = (value: KiwiValue | undefined, fallback = ''): string => (typeof value === 'string' ? value : fallback);
export const guidKey = (value: KiwiValue | undefined): string => `${num(obj(value).sessionID)}:${num(obj(value).localID)}`;

/** The GUID Figma writes for "none": a style taken off, a slot showing its default. */
export const NO_GUID: KiwiObject = { sessionID: 4294967295, localID: 4294967295 };
export const isNoGuid = (value: KiwiValue | undefined): boolean => guidKey(value) === guidKey(NO_GUID);
