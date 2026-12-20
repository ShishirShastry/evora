// The design guide the MCP server gives agents (get_design_guide): how to
// build designs in Evora that look made by a good designer, with examples
// that work as they are.

const PRINCIPLES = `# Designing well in Evora

1. Look before and after. Call status, then read_file or get_design_system to see what exists (components, styles, variables) and reuse it. After building, call render and fix what looks off: crowding, weak contrast, misalignment, text that wraps badly.
2. Build with auto layout. Every screen, section, card, row and button is a FRAME with "layout"; children use widthSizing/heightSizing (FILL to stretch, HUG to fit). Avoid absolute x/y inside layouts; they are only for decoration ("position": "ABSOLUTE").
3. One call per screen. add_layers takes a whole nested tree; edit_design runs many operations as one undoable step. Give layers clear names ("Header", "Primary button") and "ref"s to refer to them later in the same call.
4. Make it real: real copy (no lorem ipsum), real numbers, believable names, icons as VECTOR paths, images via "image": "<url>".
5. Be consistent: a spacing scale, a type scale, 1–2 brand colours plus neutrals, one corner-radius family. Put them in variables and styles when the design is more than one screen.
6. Accessibility: body text at least 16 px on the web (15–17 on phones), contrast at least 4.5:1 for text, touch targets at least 44 x 44.`;

const LAYOUT = `# Layout
- Spacing scale: 4, 8, 12, 16, 24, 32, 48, 64, 96, 128. Section padding on desktop 96–128 vertical; on phones 24 horizontal.
- Frames: desktop 1440 x 1024 (content 1200 wide, centred), tablet 834 x 1194, phone 390 x 844. Put screens side by side on the page 80 px apart.
- A page section: {"type":"FRAME","name":"Features","widthSizing":"FILL","heightSizing":"HUG","layout":{"direction":"VERTICAL","gap":48,"padding":[96,120],"crossAlign":"CENTER"}}.
- Rows that wrap (card grids): {"layout":{"direction":"HORIZONTAL","wrap":true,"gap":24,"lineGap":24}} with fixed-width cards.
- Push items apart: "gap": "auto" (space between). Centre: "align": "CENTER", "crossAlign": "CENTER".
- Text that should wrap needs a width: "widthSizing": "FILL" inside a layout, or a "width".
- min/max: "minWidth", "maxWidth", "minHeight", "maxHeight" on any layer in a layout.`;

const TYPE = `# Type (Inter ships with Evora)
- Scale (px / weight / line height): Display 64/800/72 (letterSpacing -1.5), H1 48/700/56 (-1), H2 36/700/44 (-0.5), H3 24/600/32, Body L 18/400/28, Body 16/400/24, Small 14/400/20, Caption 12/500/16 (letterSpacing 0.2).
- Emphasis inside text: "textRanges": [{"match": "free", "fontWeight": 700, "color": "#7C5CFF"}].
- Lists: "listType": "BULLETED" or "NUMBERED" with lines separated by \\n; "paragraphSpacing": 8.
- Labels in buttons: 15–16 px, weight 600. Overlines: 12 px, 600, "textCase": "UPPER", letterSpacing 1.`;

const COLOR = `# Colour
- Neutrals (light): background #FFFFFF, surface #F7F7FA, border #E6E6EB, text #0F0F14, muted text #5C5C66.
- Neutrals (dark): background #0B0B10, surface #15151C, border #26262F, text #F4F4F7, muted #A0A0AB.
- One brand colour (e.g. #7C5CFF) for primary actions and highlights; tints like #7C5CFF1A for soft backgrounds.
- Gradients: {"type":"GRADIENT_LINEAR","colors":["#7C5CFF","#00C2FF"],"angle":135}. Glows: drop shadows in the brand colour at 30–40%.
- Glass: "effects": [{"type":"GLASS","radius":12,"refraction":0.6,"depth":20,"lightIntensity":0.6}] on a frame with fill "#FFFFFF1A" over something colourful.
- Grain: {"type":"NOISE","density":0.4,"opacity":0.08}. Living backgrounds: fill {"type":"SHADER","preset":"MESH_GRADIENT","colors":["#7C5CFF","#00C2FF","#FF5CA8"]}.`;

const COMPONENTS = `# Components and variants
- Build the button once as a component ("component": true on the frame, or edit_design create_component), then place instances: {"type":"INSTANCE","component":"$button"}.
- Variants: make one component per state named "State=Default", "State=Hover"..., then edit_design create_component_set with their ids. Instances pick one with "variant": {"State": "Hover"}.
- Properties: edit_design add_component_property {component, type: TEXT|BOOLEAN|INSTANCE_SWAP, name, bind: [layer ids inside]}; instances set them with "props": {"Label": "Buy now"}.`;

const TOKENS = `# Variables (tokens) and modes
edit_design operations:
1. {"op":"create_collection","name":"Colors","modes":["Light","Dark"],"as":"colors"}
2. {"op":"create_variable","collection":"Colors","type":"COLOR","name":"bg/default","values":{"Light":"#FFFFFF","Dark":"#0B0B10"},"as":"bg"}
3. {"op":"bind_variable","ids":["<frame id>"],"property":"fills","variable":"$bg"}
4. {"op":"set_mode","id":"<dark copy of the screen>","collection":"Colors","mode":"Dark"}
Numbers (spacing, radius) are FLOAT variables bound to itemSpacing, paddingLeft…, cornerRadius. Styles: create_style {from, kind: fills|text|effects, name} then apply_style.`;

const PROTOTYPE = `# Prototypes
- Quick link: {"op":"connect","from":"<button>","to":"<next screen>"}.
- Full: {"op":"add_interaction","id":"<button>","trigger":{"type":"ON_CLICK"},"actions":[{"type":"NAVIGATE","destination":"<frame>","transition":{"type":"SMART_ANIMATE","duration":400,"easing":"EASE_OUT"}}]}.
- Hover states: trigger MOUSE_ENTER with CHANGE_TO a variant. Overlays: OPEN_OVERLAY, with the overlay frame's "overlayPosition" and "overlayBackground". Scrolling: "overflow": "VERTICAL" on the screen; sticky headers "scrollBehavior": "STICKY".
- Start a flow: {"op":"add_flow","frame":"<first screen>","name":"Onboarding"}.`;

const EXAMPLES = `# Example: a landing page hero (one add_layers call, parentId = the page id)
[{"type":"FRAME","name":"Landing","width":1440,"height":900,"fill":"#0B0B10","ref":"landing",
  "layout":{"direction":"VERTICAL","crossAlign":"CENTER","padding":[24,120,96,120],"gap":96},"heightSizing":"HUG",
  "children":[
    {"type":"FRAME","name":"Nav","widthSizing":"FILL","heightSizing":"HUG","fill":"none","layout":{"direction":"HORIZONTAL","gap":"auto","crossAlign":"CENTER"},
     "children":[
       {"type":"TEXT","text":"Lumen","fontSize":22,"fontWeight":800,"fill":"#FFFFFF"},
       {"type":"FRAME","name":"Links","fill":"none","widthSizing":"HUG","heightSizing":"HUG","layout":{"direction":"HORIZONTAL","gap":32},
        "children":[{"type":"TEXT","text":"Product","fontSize":15,"fill":"#A0A0AB"},{"type":"TEXT","text":"Pricing","fontSize":15,"fill":"#A0A0AB"},{"type":"TEXT","text":"Docs","fontSize":15,"fill":"#A0A0AB"}]},
       {"type":"FRAME","name":"Sign in","fill":"#FFFFFF14","cornerRadius":999,"stroke":{"color":"#FFFFFF26","weight":1},"widthSizing":"HUG","heightSizing":"HUG","layout":{"direction":"HORIZONTAL","padding":[10,18]},
        "children":[{"type":"TEXT","text":"Sign in","fontSize":15,"fontWeight":600,"fill":"#FFFFFF"}]}]},
    {"type":"FRAME","name":"Hero","fill":"none","widthSizing":"HUG","heightSizing":"HUG","layout":{"direction":"VERTICAL","gap":24,"crossAlign":"CENTER"},
     "children":[
       {"type":"TEXT","text":"Design at the speed of thought","width":880,"textAlign":"CENTER","fontSize":72,"fontWeight":800,"lineHeight":80,"letterSpacing":-2,"fill":"#FFFFFF",
        "textRanges":[{"match":"speed of thought","color":"#9D85FF"}]},
       {"type":"TEXT","text":"Lumen turns rough ideas into polished screens in minutes, with your team, in one place.","width":620,"textAlign":"CENTER","fontSize":20,"lineHeight":30,"fill":"#A0A0AB"},
       {"type":"FRAME","name":"Primary button","cornerRadius":12,"widthSizing":"HUG","heightSizing":"HUG","layout":{"direction":"HORIZONTAL","padding":[16,28]},
        "fill":{"type":"GRADIENT_LINEAR","colors":["#7C5CFF","#5C8CFF"],"angle":90},"shadow":{"y":12,"blur":32,"color":"#7C5CFF66"},
        "children":[{"type":"TEXT","text":"Start free","fontSize":16,"fontWeight":600,"fill":"#FFFFFF"}]}]},
    {"type":"RECTANGLE","name":"Product shot","width":1100,"height":620,"cornerRadius":20,"image":"https://picsum.photos/2200/1240","stroke":{"color":"#FFFFFF1F","weight":1}}]}]
Then: render {"id":"$landing"} is not possible across calls, so use the returned id.

# Example: icons
{"type":"VECTOR","name":"Check","width":20,"height":20,"path":"M4 10.5 L8 14.5 L16 5.5","stroke":{"color":"#34C759","weight":2,"cap":"ROUND","join":"ROUND"},"fill":"none"}

# Example: a button component set (edit_design)
[{"op":"add","parent":"<page>","layers":[
   {"type":"FRAME","name":"State=Default","ref":"b1","fill":"#7C5CFF","cornerRadius":10,"widthSizing":"HUG","heightSizing":"HUG","layout":{"direction":"HORIZONTAL","padding":[12,20]},"children":[{"type":"TEXT","ref":"l1","text":"Button","fontSize":15,"fontWeight":600,"fill":"#FFFFFF"}]},
   {"type":"FRAME","name":"State=Hover","ref":"b2","x":160,"fill":"#6A48F5","cornerRadius":10,"widthSizing":"HUG","heightSizing":"HUG","layout":{"direction":"HORIZONTAL","padding":[12,20]},"children":[{"type":"TEXT","text":"Button","fontSize":15,"fontWeight":600,"fill":"#FFFFFF"}]}]},
 {"op":"create_component","ids":["$b1"],"as":"c1"},{"op":"create_component","ids":["$b2"],"as":"c2"},
 {"op":"create_component_set","ids":["$c1","$c2"],"name":"Button","as":"button"},
 {"op":"create_instance","component":"$c1","parent":"<a frame>","variant":{"State":"Hover"}}]`;

const TOPICS: Record<string, string> = { principles: PRINCIPLES, layout: LAYOUT, type: TYPE, color: COLOR, components: COMPONENTS, tokens: TOKENS, prototype: PROTOTYPE, examples: EXAMPLES };

export function designGuide(topic: string): string {
  if (topic in TOPICS) return TOPICS[topic]!;
  return Object.values(TOPICS).join('\n\n');
}
