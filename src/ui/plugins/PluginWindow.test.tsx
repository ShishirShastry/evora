// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { editor } from '../../plugins/testing';
import { EditorContext, type EditorContextValue } from '../editor/EditorContext';
import { PluginWindow, type UiFrameHandle } from './PluginWindow';

afterEach(cleanup);

it('a plugin\'s window still counts as loaded after it is drawn again, so that messages keep reaching it', () => {
  const handle: UiFrameHandle = { frame: null, queue: [] };
  const context = { store: editor() } as unknown as EditorContextValue;
  // As the mount draws it: new props each time, as when a notification comes or goes.
  const drawn = () => (
    <EditorContext.Provider value={context}>
      <PluginWindow title="Test" width={300} height={200} html="<p>Hello</p>" handle={handle} onClose={() => undefined} />
    </EditorContext.Provider>
  );
  const { rerender, unmount } = render(drawn());
  fireEvent.load(screen.getByTitle('Test'));
  expect(handle.loaded).toBe(true);
  rerender(drawn());
  expect(handle.loaded).toBe(true);
  expect(handle.frame).not.toBeNull();
  unmount();
  expect(handle).toMatchObject({ loaded: false, frame: null });
});
