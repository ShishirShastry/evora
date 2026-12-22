import { formatKeyCombo, isFrame, isLayer, isPage, normalizeKeyCombo, parseKeyCombo, POINTER_DELAY_TRIGGERS, type Action, type Document, type FrameNode, type LayerNode, type NodeId, type Reaction, type Transition, type TriggerType, type VideoActionType } from '../document/schema';
import { figExpressionOut } from './figExpression';
import type { KiwiObject } from './kiwi';

/**
 * Prototypes written to `.fig` files with Figma's own fields: a layer's
 * interactions (`prototypeInteractions`: an event and its actions), the
 * frames flows start on (`prototypeStartingPoint`), and how a frame scrolls
 * and opens as an overlay. The reader in fig.ts is this the other way round.
 * What Figma has no place for (typing into a variable, "next mode", delays
 * before a transition) is reported.
 */

// ------------------------------------------------------------------ keys

/** The name the keyboard gives a key (as in KeyboardEvent.key), from the key code Figma keeps of it. */
function keyName(code: number): string {
  const named: Record<number, string> = { 8: 'Backspace', 9: 'Tab', 13: 'Enter', 16: 'Shift', 17: 'Control', 18: 'Alt', 27: 'Escape', 32: ' ', 33: 'PageUp', 34: 'PageDown', 35: 'End', 36: 'Home', 37: 'ArrowLeft', 38: 'ArrowUp', 39: 'ArrowRight', 40: 'ArrowDown', 46: 'Delete', 91: 'Meta', 93: 'Meta', 186: ';', 187: '=', 188: ',', 189: '-', 190: '.', 191: '/', 192: '`', 219: '[', 220: '\\', 221: ']', 222: "'" };
  if (named[code]) return named[code] as string;
  if ((code >= 48 && code <= 57) || (code >= 65 && code <= 90)) return String.fromCharCode(code).toLowerCase();
  if (code >= 96 && code <= 105) return String(code - 96);
  if (code >= 112 && code <= 123) return `F${code - 111}`;
  return '';
}

/**
 * The key of a Figma key trigger, from its key codes: the modifier keys among
 * them (16 Shift, 17 Ctrl, 18 Alt, 91 and 93 Meta) held with the last other
 * key, written as triggers here keep keys ("Ctrl+Shift+K").
 */
export function keyOf(codes: readonly number[]): string {
  const modifiers = { ctrl: false, alt: false, shift: false, meta: false };
  let key = '';
  for (const code of codes) {
    if (code === 16) modifiers.shift = true;
    else if (code === 17) modifiers.ctrl = true;
    else if (code === 18) modifiers.alt = true;
    else if (code === 91 || code === 93) modifiers.meta = true;
    else key = keyName(code);
  }
  // Only modifier keys: the last of them is the key itself.
  if (key === '') return codes.length > 0 ? keyName(codes[codes.length - 1] as number) : '';
  return formatKeyCombo({ ...modifiers, key });
}

/** The key codes Figma keeps for a trigger's key: `keyOf` the other way round. Null for a key it has no code for. */
export function keyCodesOf(key: string): number[] | null {
  const combo = parseKeyCombo(normalizeKeyCombo(key));
  const wanted = combo.key.toLowerCase();
  let code = -1;
  for (let i = 0; i < 256 && code < 0; i++) if (wanted !== '' && keyName(i).toLowerCase() === wanted) code = i;
  if (code < 0) return null;
  return [...(combo.ctrl ? [17] : []), ...(combo.alt ? [18] : []), ...(combo.shift ? [16] : []), ...(combo.meta ? [91] : []), code];
}

// ------------------------------------------------------------------ writing

export interface FigPrototypeContext {
  doc: Document;
  guid(key: string): KiwiObject;
  miss(what: string): void;
}

const TRIGGERS: Record<TriggerType, string> = { ON_CLICK: 'ON_CLICK', ON_DRAG: 'DRAG', MOUSE_ENTER: 'ON_HOVER', MOUSE_ENTER_ONCE: 'MOUSE_ENTER', ON_PRESS: 'ON_PRESS', MOUSE_DOWN: 'MOUSE_DOWN', MOUSE_UP: 'MOUSE_UP', MOUSE_LEAVE: 'MOUSE_LEAVE', AFTER_DELAY: 'AFTER_TIMEOUT', ON_KEY: 'ON_KEY_DOWN', AFTER_VIDEO_ENDS: 'ON_MEDIA_END', VIDEO_HITS_TIME: 'ON_MEDIA_HIT' };
const EASINGS: Record<Transition['easing'], string> = { LINEAR: 'LINEAR', EASE_IN: 'IN_CUBIC', EASE_OUT: 'OUT_CUBIC', EASE_IN_OUT: 'INOUT_CUBIC', EASE_IN_BACK: 'IN_BACK_CUBIC', EASE_OUT_BACK: 'OUT_BACK_CUBIC', EASE_IN_OUT_BACK: 'INOUT_BACK_CUBIC', CUSTOM: 'CUSTOM_CUBIC', GENTLE: 'GENTLE_SPRING', QUICK: 'SPRING_PRESET_ONE', BOUNCY: 'SPRING_PRESET_TWO', SLOW: 'SPRING_PRESET_THREE', CUSTOM_SPRING: 'CUSTOM_SPRING' };
const NAVIGATIONS = { NAVIGATE: 'NAVIGATE', OPEN_OVERLAY: 'OVERLAY', SWAP_OVERLAY: 'SWAP', SCROLL_TO: 'SCROLL_TO', CHANGE_TO: 'SWAP_STATE' } as const;
export const MEDIA_ACTIONS: Record<VideoActionType, string> = { PLAY: 'PLAY', PAUSE: 'PAUSE', TOGGLE_PLAY: 'TOGGLE_PLAY_PAUSE', MUTE: 'MUTE', UNMUTE: 'UNMUTE', TOGGLE_MUTE: 'TOGGLE_MUTE_UNMUTE', JUMP_TO: 'SKIP_TO', JUMP_FORWARD: 'SKIP_FORWARD', JUMP_BACKWARD: 'SKIP_BACKWARD' };

/** A transition as Figma names it. What comes in is named by the side it comes from, what goes out by the side it goes to. */
function transitionOut(transition: Transition, ctx: FigPrototypeContext): KiwiObject {
  const from = ({ LEFT: 'RIGHT', RIGHT: 'LEFT', TOP: 'BOTTOM', BOTTOM: 'TOP' } as const)[transition.direction];
  const names: Record<Transition['type'], string> = { INSTANT: 'INSTANT_TRANSITION', DISSOLVE: 'DISSOLVE', SMART_ANIMATE: 'SMART_ANIMATE', SLIDE_IN: `SLIDE_FROM_${from}`, PUSH: `PUSH_FROM_${from}`, MOVE_IN: `MOVE_FROM_${from}`, SLIDE_OUT: `SLIDE_OUT_TO_${transition.direction}`, MOVE_OUT: `MOVE_OUT_TO_${transition.direction}` };
  const spring = transition.easing === 'CUSTOM_SPRING' ? transition.spring : undefined;
  if (transition.delay > 0) ctx.miss('Delays before prototype transitions');
  return {
    transitionType: names[transition.type],
    transitionDuration: transition.duration / 1000,
    easingType: transition.easing === 'CUSTOM_SPRING' && !spring ? EASINGS.GENTLE : EASINGS[transition.easing],
    ...(transition.easing === 'CUSTOM' ? { easingFunction: [...transition.bezier] } : spring ? { easingFunction: [spring.mass, spring.stiffness, spring.damping] } : {}),
    ...(transition.matchLayers ? { transitionShouldSmartAnimate: true } : {}),
  };
}

/** Actions as Figma keeps them; those it has no place for are reported and left out. */
function actionsOut(actions: readonly Action[], ctx: FigPrototypeContext): KiwiObject[] {
  const { doc, guid, miss } = ctx;
  const out: KiwiObject[] = [];
  for (const action of actions) {
    switch (action.type) {
      case 'NAVIGATE':
      case 'OPEN_OVERLAY':
      case 'SWAP_OVERLAY':
      case 'SCROLL_TO':
      case 'CHANGE_TO':
      case 'VIDEO': {
        const target = action.destinationId === null ? undefined : doc.nodes[action.destinationId];
        // Layers in instances are not in the file; Figma names them otherwise, in a way not known.
        if (action.destinationId !== null && (!isLayer(target) || target.sourceId !== null)) {
          miss('Prototype actions on layers inside instances, or on layers that are gone');
          break;
        }
        const node: KiwiObject = target ? { transitionNodeID: guid(target.id) } : {};
        if (action.type === 'VIDEO') {
          const what = action.videoAction ?? 'TOGGLE_PLAY';
          out.push({ ...node, connectionType: 'UPDATE_MEDIA_RUNTIME', mediaAction: MEDIA_ACTIONS[what], ...(what === 'JUMP_TO' ? { mediaSkipToTime: action.videoTime ?? 0 } : what === 'JUMP_FORWARD' || what === 'JUMP_BACKWARD' ? { mediaSkipByAmount: action.videoTime ?? 5 } : {}) });
          break;
        }
        out.push({
          ...node,
          connectionType: 'INTERNAL_NODE',
          navigationType: NAVIGATIONS[action.type],
          ...transitionOut(action.transition, ctx),
          ...(action.type === 'NAVIGATE' ? { transitionPreserveScroll: action.preserveScroll === true, transitionResetScrollPosition: action.preserveScroll !== true, transitionResetInteractiveComponents: action.resetComponents === true } : {}),
          ...(action.overlayOffset && (action.type === 'OPEN_OVERLAY' || action.type === 'SWAP_OVERLAY') ? { overlayRelativePosition: { x: action.overlayOffset.x, y: action.overlayOffset.y } } : {}),
        });
        break;
      }
      case 'BACK':
        out.push({ connectionType: 'BACK' });
        break;
      case 'CLOSE_OVERLAY':
        out.push({ connectionType: 'CLOSE', ...transitionOut(action.transition, ctx) });
        break;
      case 'OPEN_LINK':
        out.push({ connectionType: 'URL', connectionURL: action.expression.trim(), openUrlInNewTab: action.newTab !== false });
        break;
      case 'SET_VARIABLE': {
        const value = action.variableId !== null && doc.variables[action.variableId] ? figExpressionOut(action.expression, doc, guid) : null;
        if (value) out.push({ connectionType: 'SET_VARIABLE', targetVariable: { id: { guid: guid(action.variableId as string) } }, targetVariableData: value });
        else miss('Prototype “set variable” actions whose value Figma cannot work out');
        break;
      }
      case 'SET_VARIABLE_MODE': {
        const collection = action.collectionId === undefined ? undefined : doc.variableCollections[action.collectionId];
        if (collection && collection.modes.some((mode) => mode.id === action.modeId)) out.push({ connectionType: 'SET_VARIABLE_MODE', targetVariableSetID: { guid: guid(collection.id) }, targetVariableModeID: guid(`mode:${action.modeId as string}`) });
        else miss('Prototype actions that go to the next mode of a collection (Figma goes only to a named one)');
        break;
      }
      case 'CONDITIONAL': {
        // "If … else if … else": a block for each condition, the last without one.
        const blocks: KiwiObject[] = [];
        let current: Action | null = action;
        let written = true;
        while (current) {
          const condition = figExpressionOut(current.expression, doc, guid, true);
          if (!condition) {
            written = false;
            break;
          }
          blocks.push({ condition, actions: actionsOut(current.then, ctx) });
          const otherwise: readonly Action[] = current.otherwise;
          current = otherwise.length === 1 && otherwise[0]?.type === 'CONDITIONAL' ? otherwise[0] : null;
          if (!current && otherwise.length > 0) blocks.push({ actions: actionsOut(otherwise, ctx) });
        }
        if (written) out.push({ connectionType: 'CONDITIONAL', conditionalActions: blocks });
        else miss('Prototype conditions Figma cannot work out');
        break;
      }
      case 'INPUT':
        miss('Typing into a variable in prototypes (Figma has no such action)');
        break;
      case 'PLAY_ANIMATION':
        miss('Prototype actions that play a frame’s animation');
        break;
    }
  }
  return out;
}

/** A layer's interactions as Figma's `prototypeInteractions`. `owner` keeps the IDs of the same interaction in two places apart. */
export function figReactionsOut(reactions: readonly Reaction[], owner: string, ctx: FigPrototypeContext): KiwiObject[] {
  const out: KiwiObject[] = [];
  for (const reaction of reactions) {
    const { trigger } = reaction;
    const event: KiwiObject = { interactionType: TRIGGERS[trigger.type] };
    if (trigger.type === 'ON_KEY') {
      const codes = keyCodesOf(trigger.key);
      if (!codes) {
        ctx.miss('Prototype key triggers of keys Figma has no code for');
        continue;
      }
      event.keyTrigger = { keyCodes: codes, triggerDevice: 'KEYBOARD' };
    }
    if (trigger.type === 'AFTER_DELAY') event.transitionTimeout = trigger.delay / 1000;
    else if (trigger.wait && POINTER_DELAY_TRIGGERS.includes(trigger.type)) event.transitionTimeout = trigger.wait / 1000;
    if (trigger.type === 'VIDEO_HITS_TIME') event.mediaHitTime = trigger.videoTime ?? 0;
    const actions = actionsOut(reaction.actions, ctx);
    if (actions.length === 0) continue;
    out.push({ id: ctx.guid(`reaction:${owner}:${reaction.id}`), event, actions, isDeleted: false, stateManagementVersion: 1 });
  }
  return out;
}

export interface FigPrototypeWriter {
  /** What a layer's node says about prototypes. */
  fields(node: LayerNode): KiwiObject;
}

/** Writes a document's prototype settings, layer by layer: it gathers first which frames open as overlays and where flows start. */
export function figPrototypeWriter(ctx: FigPrototypeContext): FigPrototypeWriter {
  const { doc, miss } = ctx;
  const overlays = new Set<NodeId>();
  const starts = new Map<NodeId, KiwiObject>();
  const gather = (actions: readonly Action[]): void => {
    for (const action of actions) {
      if ((action.type === 'OPEN_OVERLAY' || action.type === 'SWAP_OVERLAY') && action.destinationId !== null) overlays.add(action.destinationId);
      gather(action.then);
      gather(action.otherwise);
    }
  };
  for (const id in doc.nodes) {
    const node = doc.nodes[id];
    if (isLayer(node)) for (const reaction of node.reactions) gather(reaction.actions);
    else if (isPage(node)) {
      node.flows.forEach((flow, index) => {
        const start = doc.nodes[flow.startId];
        if (!isFrame(start) || start.sourceId !== null || starts.has(flow.startId)) miss('Prototype flows that start on something other than a frame, or where another starts');
        else starts.set(flow.startId, { name: flow.name, description: flow.description ?? '', position: String.fromCharCode(33 + Math.floor(index / 90)) + String.fromCharCode(33 + (index % 90)) });
      });
    }
  }
  const frame = (node: FrameNode): KiwiObject => {
    const out: KiwiObject = {};
    if (node.overflow !== 'NONE') out.scrollDirection = node.overflow;
    const overlay = overlays.has(node.id);
    if (overlay || node.overlayPosition !== 'CENTER') out.overlayPositionType = node.overlayPosition;
    if (overlay || !node.overlayCloseOutside) out.overlayBackgroundInteraction = node.overlayCloseOutside ? 'CLOSE_ON_CLICK_OUTSIDE' : 'NONE';
    if (node.overlayBackground) {
      const { color, opacity, blur } = node.overlayBackground;
      out.overlayBackgroundAppearance = { backgroundType: 'SOLID_COLOR', backgroundColor: { r: color.r, g: color.g, b: color.b, a: opacity } };
      if (blur) miss('Blur behind prototype overlays');
    }
    const start = starts.get(node.id);
    if (start) out.prototypeStartingPoint = start;
    return out;
  };
  return {
    fields(node) {
      const reactions = figReactionsOut(node.reactions, node.id, ctx);
      return {
        ...(reactions.length > 0 ? { prototypeInteractions: reactions } : {}),
        ...(node.scrollBehavior === 'FIXED' ? { scrollBehavior: 'FIXED_WHEN_CHILD_OF_SCROLLING_FRAME' } : node.scrollBehavior === 'STICKY' ? { scrollBehavior: 'STICKY_SCROLLS' } : {}),
        ...(node.type === 'FRAME' ? frame(node) : {}),
      };
    },
  };
}
