import { stripNodeLink } from '../core/ops/pasteSpecial';
import { useEffect, useState } from 'react';
import type { DocumentStorage } from '../persistence/storage';
import { GoogleReturnScreen, InviteScreen } from './collab/Screens';
import { VerifyEmailScreen } from './collab/Email';
import type { HomeView } from './collab/HomeCollab';
import { CommunityScreen } from './community/CommunityScreen';
import { EditorScreen } from './editor/EditorScreen';
import { HomeScreen } from './home/HomeScreen';
import { parsePresentHash } from './prototype/links';
import { PrototypeScreen } from './prototype/PrototypeScreen';
import { parseFileLink, parseVersionLink } from '../state/fileLinks';
import { parseEmbedPath } from '../collab/sharing';
import { EmbedScreen } from './collab/EmbedScreen';
import { ResetPasswordScreen } from './collab/AccountSecurity';
import { tabs, tabsStore } from '../state/tabs';
import { TabsHost } from './tabs/TabBar';
import { moveInRow } from './reader/arrowKeys';
import { useStore } from 'zustand';

type Route =
  | { screen: 'home'; view: HomeView }
  | { screen: 'file'; id: string; share?: boolean }
  | { screen: 'doc'; id: string; threadId?: string }
  | { screen: 'invite'; token: string }
  | { screen: 'verify-email'; token: string }
  | { screen: 'reset-password'; token: string }
  | { screen: 'google'; query: string }
  | { screen: 'community'; id: string | null }
  | { screen: 'prototype'; id: string; startId?: string }
  | { screen: 'present'; id: string; startId?: string };

/**
 * `#/` is the file browser, `#/file/<id>` is the editor for one file, and
 * `#/proto/<id>` or `#/proto/<id>/<frame>` plays that file's prototype,
 * from a frame when one is named. `#/file/<id>/share` is the editor with the
 * Share dialog open (where a prototype on this device asks to be shared).
 *
 * Collaboration (Phase 8): `#/doc/<id>` opens a shared document from the
 * collaboration server, `#/doc/<id>/comment/<thread>` opens it at a
 * comment, `#/doc/<id>/present` or `#/doc/<id>/present/<frame>` plays its
 * prototype (the link given to others: it opens for anyone the file's
 * access allows), `#/invite/<token>` is an invitation to a workspace, and
 * `#/workspace/<id>` and `#/shared` are the file browser showing a
 * workspace's files or the files shared with you. `#/auth/google?ticket=…`
 * (or `?error=…`) is where signing in with Google comes back to, and
 * `#/verify-email/<token>` is the link in the email that confirms an address,
 * `#/reset-password/<token>` a link that sets a new password.
 *
 * Phase 9: `#/community` is the Community and `#/community/<id>` one of its
 * resources; `#/recents` and `#/favorites` are the file browser showing
 * those; `#/workspace/<id>/project/<project>` one project's files, and
 * `#/workspace/<id>/trash` a workspace's trash. `#/folder/<id>` is a folder of
 * the files on this device, and `#/trash` their trash.
 */
export function parseRoute(full: string): Route {
  // A link to layers in a file (`…/node/<id>,<id>`) opens the file; the editor selects them.
  const hash = stripNodeLink(full);
  const match = /^#\/file\/([0-9A-Za-z]+)$/.exec(hash);
  if (match) return { screen: 'file', id: match[1] as string };
  const share = /^#\/file\/([0-9A-Za-z]+)\/share$/.exec(hash);
  if (share) return { screen: 'file', id: share[1] as string, share: true };
  const present = parsePresentHash(hash);
  if (present) return { screen: 'present', id: present.docId, startId: present.startId };
  const prototype = /^#\/proto\/([0-9A-Za-z-]+)(?:\/([0-9A-Za-z]+))?(?:\?[^#]*)?$/.exec(hash);
  if (prototype) return { screen: 'prototype', id: prototype[1] as string, startId: prototype[2] };
  // A link to layers or a page opens the file; the editor then goes to them (src/state/fileLinks.ts), or shows the version one names (VersionsMount).
  const placeLink = parseFileLink(hash) ?? parseVersionLink(hash);
  if (placeLink) return placeLink.kind === 'doc' ? { screen: 'doc', id: placeLink.id } : { screen: 'file', id: placeLink.id };
  const doc = /^#\/doc\/([0-9A-Za-z_-]+)(?:\/comment\/([0-9A-Za-z_-]+))?$/.exec(hash);
  if (doc) return { screen: 'doc', id: doc[1] as string, threadId: doc[2] };
  const invite = /^#\/invite\/([0-9A-Za-z_-]+)$/.exec(hash);
  if (invite) return { screen: 'invite', token: invite[1] as string };
  // The link in the email that confirms an address (server/email.ts).
  const reset = /^#\/reset-password\/([0-9A-Za-z_-]+)$/.exec(hash);
  if (reset) return { screen: 'reset-password', token: reset[1] as string };
  const verify = /^#\/verify-email\/([0-9A-Za-z_-]+)$/.exec(hash);
  if (verify) return { screen: 'verify-email', token: verify[1] as string };
  const google = /^#\/auth\/google(?:\?(.*))?$/.exec(hash);
  if (google) return { screen: 'google', query: google[1] ?? '' };
  const workspace = /^#\/workspace\/([0-9A-Za-z_-]+)$/.exec(hash);
  if (workspace) return { screen: 'home', view: { kind: 'workspace', id: workspace[1] as string } };
  const project = /^#\/workspace\/([0-9A-Za-z_-]+)\/project\/([0-9A-Za-z_-]+)$/.exec(hash);
  if (project) return { screen: 'home', view: { kind: 'workspace', id: project[1] as string, projectId: project[2] as string } };
  const trash = /^#\/workspace\/([0-9A-Za-z_-]+)\/trash$/.exec(hash);
  if (trash) return { screen: 'home', view: { kind: 'trash', id: trash[1] as string } };
  const community = /^#\/community(?:\/([0-9A-Za-z_-]+))?$/.exec(hash);
  if (community) return { screen: 'community', id: community[1] ?? null };
  if (hash === '#/trash') return { screen: 'home', view: { kind: 'device-trash' } };
  const folder = /^#\/folder\/([0-9A-Za-z_-]+)$/.exec(hash);
  if (folder) return { screen: 'home', view: { kind: 'local', folderId: folder[1] as string } };
  if (hash === '#/shared') return { screen: 'home', view: { kind: 'shared' } };
  if (hash === '#/recents') return { screen: 'home', view: { kind: 'recents' } };
  if (hash === '#/favorites') return { screen: 'home', view: { kind: 'favorites' } };
  return { screen: 'home', view: { kind: 'local' } };
}

export function App({ storage }: { storage: DocumentStorage }) {
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.hash));
  // `/embed/<id>?mode=…`: a shared file framed by another site (src/ui/collab/EmbedScreen.tsx).
  const [embed] = useState(() => parseEmbedPath(window.location.pathname, window.location.search));

  useEffect(() => {
    const onHashChange = (): void => setRoute(parseRoute(window.location.hash));
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // In the document, so that it comes before the editor's own shortcuts, which listen on the window.
  useEffect(() => {
    document.addEventListener('keydown', moveInRow);
    return () => document.removeEventListener('keydown', moveInRow);
  }, []);

  const go = (hash: string): void => {
    if (window.location.hash === hash) setRoute(parseRoute(hash));
    else window.location.hash = hash;
  };

  if (embed) return <EmbedScreen storage={storage} docId={embed.docId} mode={embed.mode} />;
  // Files open in tabs (src/state/tabs.ts): the address says which is active.
  useEffect(() => {
    if (route.screen === 'file') tabs.open({ kind: 'file', id: route.id });
    else if (route.screen === 'doc') tabs.open({ kind: 'doc', id: route.id });
    else if (route.screen === 'home' || route.screen === 'community') tabs.showHome(window.location.hash || '#/');
  }, [route]);
  const tabCount = useStore(tabsStore, (state) => state.tabs.length);
  const tabbed = route.screen === 'file' || route.screen === 'doc' || route.screen === 'home' || route.screen === 'community';
  const screen = renderScreen(route, storage, go, setRoute);
  if (!tabbed) return screen;
  // The tab bar sits above the screen once a file is open in a tab.
  return (
    <div data-tabs-host className="flex h-full flex-col">
      <TabsHost storage={storage} showBar={tabCount > 0} />
      <div className="relative min-h-0 flex-1">{screen}</div>
    </div>
  );
}

function renderScreen(route: Route, storage: DocumentStorage, go: (hash: string) => void, setRoute: (route: Route) => void) {

  if (route.screen === 'prototype') {
    return <PrototypeScreen key={`${route.id}/${route.startId ?? ''}`} storage={storage} fileId={route.id} startId={route.startId} onExit={() => go(`#/file/${route.id}`)} onShare={() => go(`#/file/${route.id}/share`)} />;
  }
  if (route.screen === 'present') {
    return <PrototypeScreen key={`doc:${route.id}/${route.startId ?? ''}`} source="shared" storage={storage} fileId={route.id} startId={route.startId} onExit={() => go(`#/doc/${route.id}`)} onHome={() => go('#/')} />;
  }
  if (route.screen === 'file') {
    return <EditorScreen key={route.id} storage={storage} fileId={route.id} openShare={route.share} onExit={() => go('#/')} />;
  }
  if (route.screen === 'doc') {
    // The thread is opened once; changing to another thread of the same document does not reload it.
    return <EditorScreen key={`doc:${route.id}`} storage={storage} fileId={route.id} source="shared" threadId={route.threadId} onExit={() => go('#/')} />;
  }
  if (route.screen === 'google') {
    // The return from Google is replaced in the history, so its ticket is not kept there.
    const replace = (hash: string): void => {
      window.history.replaceState(null, '', hash);
      setRoute(parseRoute(hash));
    };
    return <GoogleReturnScreen key={route.query} query={route.query} onDone={replace} />;
  }
  if (route.screen === 'community') {
    return <CommunityScreen storage={storage} resourceId={route.id} onNavigate={go} />;
  }
  if (route.screen === 'verify-email') {
    // The page takes the token out of the address and the history once it has it.
    return <VerifyEmailScreen key={route.token} token={route.token} onHome={() => go('#/')} />;
  }
  if (route.screen === 'reset-password') return <ResetPasswordScreen key={route.token} token={route.token} onHome={() => go('#/')} />;
  if (route.screen === 'invite') {
    return <InviteScreen key={route.token} token={route.token} onAccepted={(workspace) => go(`#/workspace/${workspace.id}`)} onHome={() => go('#/')} />;
  }
  return <HomeScreen storage={storage} onOpen={(id) => go(`#/file/${id}`)} view={route.view} onNavigate={go} />;
}
