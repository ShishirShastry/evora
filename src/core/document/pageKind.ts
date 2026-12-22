import { getPages } from '../scene/tree';
import { starterSlides } from '../slides/slides';
import { isPage, type Document, type LayerNode, type NodeId, type PageKind, type PageNode, type RGB } from './schema';

/**
 * What a page is for. An ordinary page, which holds a design, has no
 * `pageKind`; other kinds have their own toolbar and panels. The kind is kept
 * on the page rather than on the document because a page's properties already
 * go through undo, versions and collaboration on their own.
 */
export type FileKind = 'DESIGN' | PageKind;

interface KindInfo {
  /** What a file of this kind is called: "Whiteboard". */
  label: string;
  /** What a new file is named. */
  fileName: string;
  /** The colour behind the content of a new page; absent: as a design's. */
  background?: RGB;
  /** The layers the first page of a new file starts with; absent: none. */
  starter?: (page: PageNode) => LayerNode[];
}

export const FILE_KINDS: Readonly<Record<FileKind, KindInfo>> = {
  DESIGN: { label: 'Design file', fileName: 'Untitled' },
  WHITEBOARD: { label: 'Whiteboard', fileName: 'Untitled whiteboard', background: { r: 0.961, g: 0.961, b: 0.961 } },
  SLIDES: { label: 'Slides', fileName: 'Untitled slides', starter: (page) => starterSlides(page) },
};

export function pageKindOf(page: PageNode | undefined): FileKind {
  return page?.pageKind ?? 'DESIGN';
}

/** The kind of a page by its ID; a design's for anything that is not a page. */
export function pageKindById(doc: Document, pageId: NodeId): FileKind {
  const page = doc.nodes[pageId];
  return isPage(page) ? pageKindOf(page) : 'DESIGN';
}

/** The kind of a file: that of its first page. */
export function fileKind(doc: Document): FileKind {
  return pageKindOf(getPages(doc)[0]);
}

/** What a new page of a kind has that a design's page does not. */
export function pageKindProps(kind: FileKind): Partial<PageNode> {
  if (kind === 'DESIGN') return {};
  const background = FILE_KINDS[kind].background;
  return { pageKind: kind, ...(background ? { backgroundColor: { ...background } } : {}) };
}
