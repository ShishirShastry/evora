/**
 * The schema of the `.fig` files Evora writes: a subset of Figma's own Kiwi
 * schema, as Figma's files carry it (the December 2025 schema of Figma's
 * desktop and web app, as read from its files by the open-source Grida
 * project, `.ref/figma/fig.kiwi`). Every definition, field name, field number
 * and enum value here is Figma's, so the data reads the same whether it is
 * decoded with the schema the file carries or with Figma's own. Enums and
 * structs are whole; messages hold only the fields Evora writes. Nothing may
 * be added here that Figma's schema does not have: a field Figma does not
 * know would make the whole file unreadable to a reader that uses its own
 * schema.
 */
export const FIG_SCHEMA = `
enum Axis { X = 0; Y = 1; }
enum BlendMode { PASS_THROUGH = 0; NORMAL = 1; DARKEN = 2; MULTIPLY = 3; LINEAR_BURN = 4; COLOR_BURN = 5; LIGHTEN = 6; SCREEN = 7; LINEAR_DODGE = 8; COLOR_DODGE = 9; OVERLAY = 10; SOFT_LIGHT = 11; HARD_LIGHT = 12; DIFFERENCE = 13; EXCLUSION = 14; HUE = 15; SATURATION = 16; COLOR = 17; LUMINOSITY = 18; }
enum BooleanOperation { UNION = 0; INTERSECT = 1; SUBTRACT = 2; XOR = 3; }
enum DeviceRotation { NONE = 0; CCW_90 = 1; }
enum EffectType { INNER_SHADOW = 0; DROP_SHADOW = 1; FOREGROUND_BLUR = 2; BACKGROUND_BLUR = 3; REPEAT = 4; SYMMETRY = 5; GRAIN = 6; NOISE = 7; GLASS = 8; }
enum FontStyle { NORMAL = 0; ITALIC = 1; }
enum Directionality { LTR = 0; RTL = 1; }
enum FontVariantCaps { NORMAL = 0; SMALL = 1; ALL_SMALL = 2; PETITE = 3; ALL_PETITE = 4; UNICASE = 5; TITLING = 6; }
enum FontVariantNumericFigure { NORMAL = 0; LINING = 1; OLDSTYLE = 2; }
enum FontVariantNumericFraction { NORMAL = 0; DIAGONAL = 1; STACKED = 2; }
enum FontVariantNumericSpacing { NORMAL = 0; PROPORTIONAL = 1; TABULAR = 2; }
enum FontVariantPosition { NORMAL = 0; SUB = 1; SUPER = 2; }
enum GridChildAlign { AUTO = 0; MIN = 1; CENTER = 2; MAX = 3; }
enum GridTrackSizingType { FLEX = 0; FIXED = 1; HUG = 2; }
enum ExportColorProfile { DOCUMENT = 0; SRGB = 1; DISPLAY_P3_V4 = 2; CMYK = 3; }
enum ExportConstraintType { CONTENT_SCALE = 0; CONTENT_WIDTH = 1; CONTENT_HEIGHT = 2; }
enum ExportSVGIDMode { IF_NEEDED = 0; ALWAYS = 1; }
enum ImageScaleMode { STRETCH = 0; FIT = 1; FILL = 2; TILE = 3; }
enum ImageType { PNG = 0; JPEG = 1; SVG = 2; PDF = 3; MP4 = 4; }
enum LayoutGridPattern { STRIPES = 0; GRID = 1; }
enum LayoutGridType { MIN = 0; CENTER = 1; STRETCH = 2; MAX = 3; }
enum LineType { PLAIN = 0; ORDERED_LIST = 1; UNORDERED_LIST = 2; BLOCKQUOTE = 3; HEADER = 4; }
enum MessageType { JOIN_START = 0; NODE_CHANGES = 1; USER_CHANGES = 2; JOIN_END = 3; SIGNAL = 4; STYLE = 5; STYLE_SET = 6; JOIN_START_SKIP_RELOAD = 7; NOTIFY_SHOULD_UPGRADE = 8; UPGRADE_DONE = 9; UPGRADE_REFRESH = 10; SCENE_GRAPH_QUERY = 11; SCENE_GRAPH_REPLY = 12; DIFF = 13; CLIENT_BROADCAST = 14; JOIN_START_JOURNALED = 15; STREAM_START = 16; STREAM_END = 17; INTERACTIVE_SLIDE_CHANGE = 18; RECONNECT_SCENE_GRAPH_QUERY = 19; RECONNECT_SCENE_GRAPH_REPLY = 20; JOIN_END_INCREMENTAL_RECONNECT = 21; NODE_STATUS_CHANGE = 22; CLIENT_RENDERED = 23; }
enum NodePhase { CREATED = 0; REMOVED = 1; }
enum NodeType { NONE = 0; DOCUMENT = 1; CANVAS = 2; GROUP = 3; FRAME = 4; BOOLEAN_OPERATION = 5; VECTOR = 6; STAR = 7; LINE = 8; ELLIPSE = 9; RECTANGLE = 10; REGULAR_POLYGON = 11; ROUNDED_RECTANGLE = 12; TEXT = 13; SLICE = 14; SYMBOL = 15; INSTANCE = 16; STICKY = 17; SHAPE_WITH_TEXT = 18; CONNECTOR = 19; CODE_BLOCK = 20; WIDGET = 21; STAMP = 22; MEDIA = 23; HIGHLIGHT = 24; SECTION = 25; SECTION_OVERLAY = 26; WASHI_TAPE = 27; VARIABLE = 28; TABLE = 29; TABLE_CELL = 30; VARIABLE_SET = 31; SLIDE = 32; ASSISTED_LAYOUT = 33; INTERACTIVE_SLIDE_ELEMENT = 34; VARIABLE_OVERRIDE = 35; MODULE = 36; SLIDE_GRID = 37; SLIDE_ROW = 38; RESPONSIVE_SET = 39; CODE_COMPONENT = 40; TEXT_PATH = 41; CODE_INSTANCE = 42; CODE_LIBRARY = 43; CODE_FILE = 44; CODE_LAYER = 45; BRUSH = 46; MANAGED_STRING = 47; TRANSFORM = 48; CMS_RICH_TEXT = 49; REPEATER = 50; JSX = 51; EMBEDDED_PROTOTYPE = 52; REACT_FIBER = 53; RESPONSIVE_NODE_SET = 54; WEBPAGE = 55; KEYFRAME = 56; KEYFRAME_TRACK = 57; ANIMATION_PRESET_INSTANCE = 58; }
enum NumberUnits { RAW = 0; PIXELS = 1; PERCENT = 2; }
enum OpenTypeFeature { PCAP = 0; C2PC = 1; CASE = 2; CPSP = 3; TITL = 4; UNIC = 5; ZERO = 6; SINF = 7; ORDN = 8; AFRC = 9; DNOM = 10; NUMR = 11; LIGA = 12; CLIG = 13; DLIG = 14; HLIG = 15; RLIG = 16; AALT = 17; CALT = 18; RCLT = 19; SALT = 20; RVRN = 21; VERT = 22; SWSH = 23; CSWH = 24; NALT = 25; CCMP = 26; STCH = 27; HIST = 28; SIZE = 29; ORNM = 30; ITAL = 31; RAND = 32; DTLS = 33; FLAC = 34; MGRK = 35; SSTY = 36; KERN = 37; FWID = 38; HWID = 39; HALT = 40; TWID = 41; QWID = 42; PWID = 43; JUST = 44; LFBD = 45; OPBD = 46; RTBD = 47; PALT = 48; PKNA = 49; LTRA = 50; LTRM = 51; RTLA = 52; RTLM = 53; ABRV = 54; ABVM = 55; ABVS = 56; VALT = 57; VHAL = 58; BLWF = 59; BLWM = 60; BLWS = 61; AKHN = 62; CJCT = 63; CFAR = 64; CPCT = 65; CURS = 66; DIST = 67; EXPT = 68; FALT = 69; FINA = 70; FIN2 = 71; FIN3 = 72; HALF = 73; HALN = 74; HKNA = 75; HNGL = 76; HOJO = 77; INIT = 78; ISOL = 79; JP78 = 80; JP83 = 81; JP90 = 82; JP04 = 83; LJMO = 84; LOCL = 85; MARK = 86; MEDI = 87; MED2 = 88; MKMK = 89; NLCK = 90; NUKT = 91; PREF = 92; PRES = 93; VPAL = 94; PSTF = 95; PSTS = 96; RKRF = 97; RPHF = 98; RUBY = 99; SMPL = 100; TJMO = 101; TNAM = 102; TRAD = 103; VATU = 104; VJMO = 105; VKNA = 106; VKRN = 107; VRTR = 108; VRT2 = 109; SS01 = 110; SS02 = 111; SS03 = 112; SS04 = 113; SS05 = 114; SS06 = 115; SS07 = 116; SS08 = 117; SS09 = 118; SS10 = 119; SS11 = 120; SS12 = 121; SS13 = 122; SS14 = 123; SS15 = 124; SS16 = 125; SS17 = 126; SS18 = 127; SS19 = 128; SS20 = 129; CV01 = 130; CV02 = 131; CV03 = 132; CV04 = 133; CV05 = 134; CV06 = 135; CV07 = 136; CV08 = 137; CV09 = 138; CV10 = 139; CV11 = 140; CV12 = 141; CV13 = 142; CV14 = 143; CV15 = 144; CV16 = 145; CV17 = 146; CV18 = 147; CV19 = 148; CV20 = 149; CV21 = 150; CV22 = 151; CV23 = 152; CV24 = 153; CV25 = 154; CV26 = 155; CV27 = 156; CV28 = 157; CV29 = 158; CV30 = 159; CV31 = 160; CV32 = 161; CV33 = 162; CV34 = 163; CV35 = 164; CV36 = 165; CV37 = 166; CV38 = 167; CV39 = 168; CV40 = 169; CV41 = 170; CV42 = 171; CV43 = 172; CV44 = 173; CV45 = 174; CV46 = 175; CV47 = 176; CV48 = 177; CV49 = 178; CV50 = 179; CV51 = 180; CV52 = 181; CV53 = 182; CV54 = 183; CV55 = 184; CV56 = 185; CV57 = 186; CV58 = 187; CV59 = 188; CV60 = 189; CV61 = 190; CV62 = 191; CV63 = 192; CV64 = 193; CV65 = 194; CV66 = 195; CV67 = 196; CV68 = 197; CV69 = 198; CV70 = 199; CV71 = 200; CV72 = 201; CV73 = 202; CV74 = 203; CV75 = 204; CV76 = 205; CV77 = 206; CV78 = 207; CV79 = 208; CV80 = 209; CV81 = 210; CV82 = 211; CV83 = 212; CV84 = 213; CV85 = 214; CV86 = 215; CV87 = 216; CV88 = 217; CV89 = 218; CV90 = 219; CV91 = 220; CV92 = 221; CV93 = 222; CV94 = 223; CV95 = 224; CV96 = 225; CV97 = 226; CV98 = 227; CV99 = 228; }
enum PaintType { SOLID = 0; GRADIENT_LINEAR = 1; GRADIENT_RADIAL = 2; GRADIENT_ANGULAR = 3; GRADIENT_DIAMOND = 4; IMAGE = 5; EMOJI = 6; VIDEO = 7; PATTERN = 8; NOISE = 9; }
enum PrototypeDeviceType { NONE = 0; PRESET = 1; CUSTOM = 2; PRESENTATION = 3; }
enum StackAlign { MIN = 0; CENTER = 1; MAX = 2; BASELINE = 3; }
enum StackCounterAlign { MIN = 0; CENTER = 1; MAX = 2; STRETCH = 3; AUTO = 4; BASELINE = 5; }
enum StackCounterAlignContent { AUTO = 0; SPACE_BETWEEN = 1; }
enum StackJustify { MIN = 0; CENTER = 1; MAX = 2; SPACE_EVENLY = 3; SPACE_BETWEEN = 4; }
enum StackMode { NONE = 0; HORIZONTAL = 1; VERTICAL = 2; GRID = 3; }
enum StackPositioning { AUTO = 0; ABSOLUTE = 1; }
enum StackSize { FIXED = 0; RESIZE_TO_FIT = 1; RESIZE_TO_FIT_WITH_IMPLICIT_SIZE = 2; }
enum StackWrap { NO_WRAP = 0; WRAP = 1; }
enum StrokeAlign { CENTER = 0; INSIDE = 1; OUTSIDE = 2; }
enum StrokeCap { NONE = 0; ROUND = 1; SQUARE = 2; ARROW_LINES = 3; ARROW_EQUILATERAL = 4; DIAMOND_FILLED = 5; TRIANGLE_FILLED = 6; HIGHLIGHT = 7; WASHI_TAPE_1 = 8; WASHI_TAPE_2 = 9; WASHI_TAPE_3 = 10; WASHI_TAPE_4 = 11; WASHI_TAPE_5 = 12; WASHI_TAPE_6 = 13; CIRCLE_FILLED = 14; }
enum StrokeJoin { MITER = 0; BEVEL = 1; ROUND = 2; }
enum StyleType { NONE = 0; FILL = 1; STROKE = 2; TEXT = 3; EFFECT = 4; EXPORT = 5; GRID = 6; }
enum TextAlignHorizontal { LEFT = 0; CENTER = 1; RIGHT = 2; JUSTIFIED = 3; }
enum TextAlignVertical { TOP = 0; CENTER = 1; BOTTOM = 2; }
enum TextAutoResize { NONE = 0; WIDTH_AND_HEIGHT = 1; HEIGHT = 2; }
enum TextCase { ORIGINAL = 0; UPPER = 1; LOWER = 2; TITLE = 3; SMALL_CAPS = 4; SMALL_CAPS_FORCED = 5; }
enum TextDecoration { NONE = 0; UNDERLINE = 1; STRIKETHROUGH = 2; }
enum TextTruncation { DISABLED = 0; ENDING = 1; }
enum VariableDataType { BOOLEAN = 0; FLOAT = 1; STRING = 2; ALIAS = 3; COLOR = 4; EXPRESSION = 5; MAP = 6; SYMBOL_ID = 7; FONT_STYLE = 8; TEXT_DATA = 9; INVALID = 10; NODE_FIELD_ALIAS = 11; CMS_ALIAS = 12; PROP_REF = 13; IMAGE = 14; MANAGED_STRING_ALIAS = 15; LINK = 16; JS_RUNTIME_ALIAS = 17; SLOT_CONTENT_ID = 18; DATE = 19; KEYFRAME_TRACK_ID = 20; KEYFRAME_TRACK_PARAMETER_DATA = 21; }
enum DocumentColorProfile { LEGACY = 0; SRGB = 1; DISPLAY_P3 = 2; }
enum VariableField { MISSING = 0; CORNER_RADIUS = 1; PARAGRAPH_SPACING = 2; PARAGRAPH_INDENT = 3; STROKE_WEIGHT = 4; STACK_SPACING = 5; STACK_PADDING_LEFT = 6; STACK_PADDING_TOP = 7; STACK_PADDING_RIGHT = 8; STACK_PADDING_BOTTOM = 9; VISIBLE = 10; TEXT_DATA = 11; WIDTH = 12; HEIGHT = 13; RECTANGLE_TOP_LEFT_CORNER_RADIUS = 14; RECTANGLE_TOP_RIGHT_CORNER_RADIUS = 15; RECTANGLE_BOTTOM_LEFT_CORNER_RADIUS = 16; RECTANGLE_BOTTOM_RIGHT_CORNER_RADIUS = 17; BORDER_TOP_WEIGHT = 18; BORDER_BOTTOM_WEIGHT = 19; BORDER_LEFT_WEIGHT = 20; BORDER_RIGHT_WEIGHT = 21; VARIANT_PROPERTIES = 22; STACK_COUNTER_SPACING = 23; MIN_WIDTH = 24; MAX_WIDTH = 25; MIN_HEIGHT = 26; MAX_HEIGHT = 27; FONT_FAMILY = 28; FONT_STYLE = 29; FONT_VARIATIONS = 30; OPACITY = 31; FONT_SIZE = 32; LETTER_SPACING = 34; LINE_HEIGHT = 36; OVERRIDDEN_SYMBOL_ID = 37; HYPERLINK = 38; CMS_SERIALIZED_RICH_TEXT_DATA = 39; SLOT_CONTENT_ID = 40; GRID_ROW_GAP = 41; GRID_COLUMN_GAP = 42; X_POSITION = 43; Y_POSITION = 44; ROTATION = 45; }
enum VariableResolvedDataType { BOOLEAN = 0; FLOAT = 1; STRING = 2; COLOR = 4; MAP = 5; SYMBOL_ID = 6; FONT_STYLE = 7; TEXT_DATA = 8; IMAGE = 9; LINK = 10; JS_RUNTIME_ALIAS = 11; SLOT_CONTENT_ID = 12; KEYFRAME_TRACK_ID = 13; KEYFRAME_TRACK_PARAMETER_DATA = 14; }
enum VariableScope { ALL_SCOPES = 0; TEXT_CONTENT = 1; CORNER_RADIUS = 2; WIDTH_HEIGHT = 3; GAP = 4; ALL_FILLS = 5; FRAME_FILL = 6; SHAPE_FILL = 7; TEXT_FILL = 8; STROKE = 9; STROKE_FLOAT = 10; EFFECT_FLOAT = 11; EFFECT_COLOR = 12; OPACITY = 13; FONT_STYLE = 14; FONT_FAMILY = 15; FONT_SIZE = 16; LINE_HEIGHT = 17; LETTER_SPACING = 18; PARAGRAPH_SPACING = 19; PARAGRAPH_INDENT = 20; FONT_VARIATIONS = 21; TRANSFORM = 22; }
message ArcData { float startingAngle = 1; float endingAngle = 2; float innerRadius = 3; }
struct Blob { byte[] bytes; }
struct Color { float r; float g; float b; float a; }
struct ColorStop { Color color; float position; }
message Effect { EffectType type = 1; Color color = 2; Vector offset = 3; float radius = 4; bool visible = 5; BlendMode blendMode = 6; float spread = 7; }
struct ExportConstraint { ExportConstraintType type; float value; }
struct FontName { string family; string style; string postscript; }
message FontVariation { uint axisTag = 1; string axisName = 2; float value = 3; }
struct GUID { uint sessionID; uint localID; }
message GUIDGridTrackSizeMap { GUIDGridTrackSizeMapEntry[] entries = 1; }
message GUIDGridTrackSizeMapEntry { GUID id = 1; GridTrackSize trackSize = 2; }
message GUIDPositionMap { GUIDPositionMapEntry[] entries = 1; }
message GUIDPositionMapEntry { GUID id = 1; string position = 2; }
message GridTrackSize { GridTrackSizingFunction minSizing = 1; GridTrackSizingFunction maxSizing = 2; }
message GridTrackSizingFunction { GridTrackSizingType type = 1; float value = 2; }
message Hyperlink { string url = 1; GUID guid = 2; bool openInNewTab = 3; }
message Image { byte[] hash = 1; string name = 2; }
message LayoutGrid { LayoutGridType type = 1; Axis axis = 2; bool visible = 3; int numSections = 4; float offset = 5; float sectionSize = 6; float gutterSize = 7; Color color = 8; LayoutGridPattern pattern = 9; }
struct Matrix { float m00; float m01; float m02; float m10; float m11; float m12; }
message Message { MessageType type = 1; uint sessionID = 2; uint ackID = 3; NodeChange[] nodeChanges = 4; Blob[] blobs = 6; }
message NodeChange { GUID guid = 1; NodePhase phase = 2; ParentIndex parentIndex = 3; NodeType type = 4; string name = 5; bool visible = 6; bool locked = 7; float opacity = 8; BlendMode blendMode = 9; uint count = 10; Vector size = 11; Matrix transform = 12; float[] dashPattern = 13; bool backgroundEnabled = 15; bool mask = 16; float backgroundOpacity = 19; float cornerRadius = 20; float fontSize = 21; float paragraphIndent = 22; float paragraphSpacing = 23; float starInnerScale = 24; float strokeWeight = 26; StrokeAlign strokeAlign = 29; StrokeCap strokeCap = 30; StrokeJoin strokeJoin = 31; TextAlignHorizontal textAlignHorizontal = 32; TextAlignVertical textAlignVertical = 33; TextCase textCase = 34; TextDecoration textDecoration = 35; BooleanOperation booleanOperation = 36; Paint[] fillPaints = 38; Paint[] strokePaints = 39; Number lineHeight = 40; FontName fontName = 41; TextData textData = 42; Effect[] effects = 43; ExportSettings[] exportSettings = 45; TextAutoResize textAutoResize = 46; LayoutGrid[] layoutGrids = 47; VectorData vectorData = 48; uint styleID = 49; Color backgroundColor = 50; StackMode stackMode = 105; float stackSpacing = 107; SymbolData symbolData = 113; bool frameMaskDisabled = 115; bool resizeToFit = 117; bool fontVariantCommonLigatures = 127; bool fontVariantContextualLigatures = 128; bool fontVariantDiscretionaryLigatures = 129; bool fontVariantHistoricalLigatures = 130; bool fontVariantOrdinal = 131; bool fontVariantSlashedZero = 132; FontVariantNumericFigure fontVariantNumericFigure = 133; FontVariantNumericSpacing fontVariantNumericSpacing = 134; FontVariantNumericFraction fontVariantNumericFraction = 135; FontVariantCaps fontVariantCaps = 136; FontVariantPosition fontVariantPosition = 137; Color prototypeBackgroundColor = 141; bool internalOnly = 142; float rectangleTopLeftCornerRadius = 145; float rectangleTopRightCornerRadius = 146; float rectangleBottomLeftCornerRadius = 147; float rectangleBottomRightCornerRadius = 148; bool rectangleCornerRadiiIndependent = 149; bool proportionsConstrained = 151; StyleType styleType = 163; Number letterSpacing = 165; PrototypeDevice prototypeDevice = 184; string styleDescription = 191; ArcData arcData = 195; PluginData[] pluginData = 204; OpenTypeFeature[] toggledOnOTFeatures = 205; OpenTypeFeature[] toggledOffOTFeatures = 206; float stackHorizontalPadding = 209; float stackVerticalPadding = 210; StackSize stackCounterSizing = 221; Hyperlink hyperlink = 223; bool isStateGroup = 225; StackSize stackPrimarySizing = 229; StackJustify stackPrimaryAlignItems = 230; StackAlign stackCounterAlignItems = 231; float stackChildPrimaryGrow = 232; float stackPaddingRight = 233; float stackPaddingBottom = 234; StackCounterAlign stackChildAlignSelf = 236; FontVariation[] fontVariations = 260; float listSpacing = 264; StackPositioning stackPositioning = 269; bool stackReverseZIndex = 271; TextTruncation textTruncation = 280; bool bordersTakeSpace = 294; float borderTopWeight = 295; float borderBottomWeight = 296; float borderLeftWeight = 297; float borderRightWeight = 298; bool borderStrokeWeightsIndependent = 299; VariableDataMap variableConsumptionMap = 307; VariableSetMode[] variableSetModes = 312; VariableSetID variableSetID = 313; VariableResolvedDataType variableResolvedType = 314; VariableDataValues variableDataValues = 315; VariableModeBySetMap variableModeBySetMap = 316; string description = 318; StackWrap stackWrap = 323; float stackCounterSpacing = 324; OptionalVector minSize = 325; OptionalVector maxSize = 326; StyleId styleIdForFill = 332; StyleId styleIdForStrokeFill = 333; StyleId styleIdForText = 334; StyleId styleIdForEffect = 335; StyleId styleIdForGrid = 336; StackCounterAlignContent stackCounterAlignContent = 343; int maxLines = 351; VariableScope[] variableScopes = 353; OptionalVector targetAspectRatio = 423; GUIDPositionMap gridRows = 435; GUIDPositionMap gridColumns = 436; float gridRowGap = 437; float gridColumnGap = 438; GUID gridRowAnchor = 439; GUID gridColumnAnchor = 440; uint gridRowSpan = 441; uint gridColumnSpan = 442; GUIDGridTrackSizeMap gridColumnsSizing = 474; GUIDGridTrackSizeMap gridRowsSizing = 475; GridChildAlign gridChildVerticalAlign = 476; GridChildAlign gridChildHorizontalAlign = 477; uint textUserLayoutVersion = 203; DocumentColorProfile documentColorProfile = 349; DerivedTextData derivedTextData = 359; NodeChange[] derivedSymbolData = 125; int derivedSymbolDataLayoutVersion = 196; }
struct Number { float value; NumberUnits units; }
message OptionalVector { Vector value = 1; }
message Paint { PaintType type = 1; Color color = 2; float opacity = 3; bool visible = 4; BlendMode blendMode = 5; ColorStop[] stops = 6; Matrix transform = 7; Image image = 8; ImageScaleMode imageScaleMode = 10; float rotation = 11; float scale = 12; PaintFilterMessage paintFilter = 14; VariableData colorVar = 21; }
message ExportSettings { string suffix = 1; ImageType imageType = 2; ExportConstraint constraint = 3; ExportSVGIDMode svgIDMode = 5; bool svgOutlineText = 6; bool contentsOnly = 7; bool useAbsoluteBounds = 9; ExportColorProfile colorProfile = 10; float quality = 11; }
message PaintFilterMessage { float tint = 1; float shadows = 2; float highlights = 3; float detail = 4; float exposure = 5; float vignette = 6; float temperature = 7; float vibrance = 8; float contrast = 9; float brightness = 10; }
struct ParentIndex { GUID guid; string position; }
message PluginData { string pluginID = 1; string value = 2; string key = 3; }
message PrototypeDevice { PrototypeDeviceType type = 1; Vector size = 2; string presetIdentifier = 3; DeviceRotation rotation = 4; }
message StyleId { GUID guid = 1; }
message Glyph { uint commandsBlob = 1; Vector position = 2; float fontSize = 4; uint firstCharacter = 5; float advance = 6; float rotation = 9; }
message Baseline { Vector position = 1; float width = 2; float lineY = 3; float lineHeight = 4; uint firstCharacter = 5; uint endCharacter = 6; float lineAscent = 7; }
message FontMetaData { FontName key = 1; float fontLineHeight = 2; FontStyle fontStyle = 4; int fontWeight = 5; }
message DerivedTextLineData { Directionality directionality = 1; }
message DerivedTextData { Vector layoutSize = 1; Baseline[] baselines = 2; Glyph[] glyphs = 3; FontMetaData[] fontMetaData = 6; int truncationStartIndex = 8; float truncatedHeight = 9; DerivedTextLineData[] derivedLines = 12; }
message SymbolData { GUID symbolID = 1; }
message TextData { string characters = 1; uint[] characterStyleIDs = 2; NodeChange[] styleOverrideTable = 3; TextLineData[] lines = 12; }
enum SourceDirectionality { AUTO = 0; LTR = 1; RTL = 2; }
message TextLineData { LineType lineType = 1; int indentationLevel = 2; bool isFirstLineOfList = 8; SourceDirectionality sourceDirectionality = 9; }
message VariableAnyValue { bool boolValue = 1; string textValue = 2; float floatValue = 3; VariableID alias = 4; Color colorValue = 5; }
message VariableData { VariableAnyValue value = 1; VariableDataType dataType = 2; VariableResolvedDataType resolvedDataType = 3; }
message VariableDataMap { VariableDataMapEntry[] entries = 1; }
message VariableDataMapEntry { VariableData variableData = 2; VariableField variableField = 3; }
message VariableDataValues { VariableDataValuesEntry[] entries = 1; }
message VariableDataValuesEntry { GUID modeID = 1; VariableData variableData = 2; }
message VariableID { GUID guid = 1; }
message VariableModeBySetMap { VariableModeBySetMapEntry[] entries = 1; }
message VariableModeBySetMapEntry { VariableSetID variableSetID = 1; GUID variableModeID = 2; }
message VariableSetID { GUID guid = 1; }
message VariableSetMode { GUID id = 1; string name = 2; string sortPosition = 3; }
struct Vector { float x; float y; }
message VectorData { uint vectorNetworkBlob = 1; Vector normalizedSize = 2; }
`;
