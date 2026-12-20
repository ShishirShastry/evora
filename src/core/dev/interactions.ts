import { EASING_CURVES, durationOf, isSpring, springAt, springDuration, springOf } from '../prototype/easing';
import { isLayer, type Action, type Document, type EasingType, type LayerNode, type NodeId, type Transition, type TriggerType } from '../document/schema';

/**
 * A layer's prototype interactions, as a developer reads them: what sets
 * each off, what it does, where it goes and how it moves, with the motion
 * written as CSS (`transition`, `cubic-bezier`) so it can be copied.
 */

const TRIGGER_WORDS: Record<TriggerType, string> = {
  ON_CLICK: 'On click',
  ON_DRAG: 'On drag',
  MOUSE_ENTER: 'While hovering',
  ON_PRESS: 'While pressing',
  AFTER_DELAY: 'After delay',
  ON_KEY: 'On key',
  MOUSE_LEAVE: 'Mouse leave',
  MOUSE_UP: 'Mouse up',
  MOUSE_DOWN: 'Mouse down',
  MOUSE_ENTER_ONCE: 'Mouse enter',
  AFTER_VIDEO_ENDS: 'After video ends',
  VIDEO_HITS_TIME: 'Video hits time',
};

const ACTION_WORDS: Record<Action['type'], string> = {
  NAVIGATE: 'Navigate to',
  OPEN_OVERLAY: 'Open overlay',
  SWAP_OVERLAY: 'Swap overlay',
  CLOSE_OVERLAY: 'Close overlay',
  SCROLL_TO: 'Scroll to',
  BACK: 'Back',
  CHANGE_TO: 'Change to',
  SET_VARIABLE: 'Set variable',
  CONDITIONAL: 'If',
  INPUT: 'Input into',
  OPEN_LINK: 'Open link',
  SET_VARIABLE_MODE: 'Set variable mode',
  VIDEO: 'Video',
  PLAY_ANIMATION: 'Play animation',
};

/** An easing as CSS writes it. */
export function cssEasing(easing: EasingType, bezier: readonly [number, number, number, number], transition?: Pick<Transition, 'easing' | 'spring'>): string {
  if (easing === 'CUSTOM') return `cubic-bezier(${bezier.join(', ')})`;
  const named: Partial<Record<EasingType, string>> = { LINEAR: 'linear', EASE_IN: 'ease-in', EASE_OUT: 'ease-out', EASE_IN_OUT: 'ease-in-out' };
  if (named[easing]) return named[easing]!;
  if (isSpring(easing)) {
    // A spring as CSS linear(): sampled at 24 points along its settling time.
    const spring = springOf({ easing, spring: transition?.spring });
    const points = Array.from({ length: 25 }, (_, i) => Math.round(springAt(spring, ((i / 24) * springDuration(spring)) / 1000) * 1000) / 1000);
    return `linear(${points.join(', ')})`;
  }
  const curve = EASING_CURVES[easing];
  return curve ? `cubic-bezier(${curve.join(', ')})` : 'ease';
}

/** A transition as a CSS `transition` value, or null for an instant one. */
export function cssTransition(transition: Transition, property = 'all'): string | null {
  if (transition.type === 'INSTANT' || transition.duration <= 0) return null;
  return `${property} ${Math.round(durationOf(transition))}ms ${cssEasing(transition.easing, transition.bezier, transition)}${transition.delay > 0 ? ` ${Math.round(transition.delay)}ms` : ''}`;
}

export interface InteractionRow {
  trigger: string;
  action: string;
  /** Where it goes, by name, when it goes somewhere. */
  destination?: string;
  /** The motion, readable: "Smart animate, 300ms ease-out". */
  motion?: string;
  /** The motion as CSS. */
  css?: string;
}

function actionRows(doc: Document, trigger: string, actions: readonly Action[], out: InteractionRow[]): void {
  for (const action of actions) {
    const destination = action.destinationId ? doc.nodes[action.destinationId]?.name : undefined;
    const t = action.transition;
    const kind = t.type.toLowerCase().replace(/_/g, ' ');
    const motion = t.type === 'INSTANT' ? undefined : `${kind.charAt(0).toUpperCase()}${kind.slice(1)}, ${Math.round(t.duration)}ms ${cssEasing(t.easing, t.bezier)}`;
    const extra = action.type === 'OPEN_LINK' ? action.expression : action.type === 'SET_VARIABLE' ? `${doc.variables[action.variableId ?? '']?.name ?? 'variable'} = ${action.expression}` : action.type === 'CONDITIONAL' ? action.expression : undefined;
    out.push({ trigger, action: extra ? `${ACTION_WORDS[action.type]} ${extra}` : ACTION_WORDS[action.type], destination, motion, css: cssTransition(t) ?? undefined });
    if (action.type === 'CONDITIONAL') {
      actionRows(doc, `${trigger} (if)`, action.then, out);
      actionRows(doc, `${trigger} (else)`, action.otherwise, out);
    }
  }
}

/** Every interaction on a layer, one row an action. */
export function interactionsOf(doc: Document, id: NodeId): InteractionRow[] {
  const node = doc.nodes[id];
  if (!isLayer(node)) return [];
  const out: InteractionRow[] = [];
  for (const reaction of node.reactions) {
    const trigger = reaction.trigger as { type: TriggerType; key?: string; delay?: number };
    const key = trigger.type === 'ON_KEY' && trigger.key ? ` ${trigger.key}` : '';
    const delay = trigger.type === 'AFTER_DELAY' && typeof trigger.delay === 'number' ? ` ${trigger.delay}ms` : '';
    actionRows(doc, `${TRIGGER_WORDS[trigger.type]}${key}${delay}`, reaction.actions, out);
  }
  return out;
}

/** CSS lines a layer's interactions suggest: a pointer for what is clicked, and the motion of a hover or press. */
export function interactionCss(node: LayerNode): string[] {
  const out: string[] = [];
  if (node.reactions.some((reaction) => reaction.trigger.type === 'ON_CLICK' || reaction.trigger.type === 'ON_PRESS')) out.push('cursor: pointer;');
  for (const reaction of node.reactions) {
    if (reaction.trigger.type !== 'MOUSE_ENTER' && reaction.trigger.type !== 'ON_PRESS') continue;
    const action = reaction.actions.find((entry) => entry.type === 'CHANGE_TO' && entry.transition.type !== 'INSTANT');
    const css = action ? cssTransition(action.transition) : null;
    if (css) {
      out.push(`/* ${reaction.trigger.type === 'MOUSE_ENTER' ? ':hover' : ':active'} changes to another variant */ transition: ${css};`);
      break;
    }
  }
  return out;
}
