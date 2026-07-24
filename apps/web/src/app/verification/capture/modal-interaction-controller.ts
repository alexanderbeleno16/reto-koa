interface DocumentScrollLock {
  readonly rootOverflow: string;
  readonly bodyOverflow: string;
  readonly bodyPosition: string;
  readonly bodyTop: string;
  readonly bodyWidth: string;
  readonly scrollPosition: number;
  readonly owners: Set<object>;
}

interface InertOwnership {
  readonly value: string | null;
  readonly owners: Set<object>;
}

interface ModalInteractionConfig {
  readonly manageExternalInert?: boolean;
}

interface DocumentInteractionState {
  scrollLock: DocumentScrollLock | null;
  readonly inertOwnership: Map<HTMLElement, InertOwnership>;
}

const documentInteractionStates = new WeakMap<Document, DocumentInteractionState>();

export class ModalInteractionController {
  private readonly owner = {};
  private scrollActive = false;
  private inertElements: Set<HTMLElement> | null = null;

  constructor(
    private readonly document: Document,
    private readonly host: HTMLElement,
    private readonly config: ModalInteractionConfig = {},
  ) {}

  activate(): void {
    if (this.config.manageExternalInert !== false) {
      this.inertExternalContent();
    }
    this.lockDocumentScroll();
  }

  restore(): void {
    this.restoreExternalContent();
    this.restoreDocumentScroll();
  }

  private lockDocumentScroll(): void {
    if (this.scrollActive) {
      return;
    }

    const state = this.getDocumentState();
    if (state.scrollLock === null) {
      const { documentElement, body, defaultView } = this.document;
      const scrollPosition = defaultView?.scrollY ?? 0;
      state.scrollLock = {
        rootOverflow: documentElement.style.overflow,
        bodyOverflow: body.style.overflow,
        bodyPosition: body.style.position,
        bodyTop: body.style.top,
        bodyWidth: body.style.width,
        scrollPosition,
        owners: new Set(),
      };
      documentElement.style.overflow = 'hidden';
      body.style.overflow = 'hidden';
      body.style.position = 'fixed';
      body.style.top = `-${scrollPosition}px`;
      body.style.width = '100%';
    }

    state.scrollLock.owners.add(this.owner);
    this.scrollActive = true;
  }

  private inertExternalContent(): void {
    if (this.inertElements !== null) {
      return;
    }

    const state = this.getDocumentState();
    const inertElements = new Set<HTMLElement>();
    let modalPath: HTMLElement | null = this.host;
    while (modalPath !== null && modalPath !== this.document.body) {
      const parent: HTMLElement | null = modalPath.parentElement;
      if (parent === null) {
        break;
      }

      for (const sibling of Array.from(parent.children)) {
        if (
          sibling === modalPath ||
          !(sibling instanceof HTMLElement) ||
          sibling.contains(this.host)
        ) {
          continue;
        }

        const value = sibling.getAttribute('inert');
        let ownership = state.inertOwnership.get(sibling);
        if (ownership === undefined) {
          ownership = { value, owners: new Set() };
          state.inertOwnership.set(sibling, ownership);
        }
        ownership.owners.add(this.owner);
        inertElements.add(sibling);
        if (ownership.value === null) {
          sibling.setAttribute('inert', '');
        }
      }
      modalPath = parent;
    }
    this.inertElements = inertElements;
  }

  private restoreExternalContent(): void {
    const inertElements = this.inertElements;
    if (inertElements === null) {
      return;
    }

    this.inertElements = null;
    const state = documentInteractionStates.get(this.document);
    if (state === undefined) {
      return;
    }

    for (const element of inertElements) {
      const ownership = state.inertOwnership.get(element);
      if (ownership === undefined) {
        continue;
      }
      ownership.owners.delete(this.owner);
      if (ownership.owners.size > 0) {
        continue;
      }

      state.inertOwnership.delete(element);
      if (ownership.value === null) {
        element.removeAttribute('inert');
      } else {
        element.setAttribute('inert', ownership.value);
      }
    }
    this.deleteDocumentStateIfUnused(state);
  }

  private restoreDocumentScroll(): void {
    if (!this.scrollActive) {
      return;
    }

    this.scrollActive = false;
    const state = documentInteractionStates.get(this.document);
    const scrollLock = state?.scrollLock;
    if (state === undefined || scrollLock === null || scrollLock === undefined) {
      return;
    }

    scrollLock.owners.delete(this.owner);
    if (scrollLock.owners.size > 0) {
      return;
    }

    const { documentElement, body, defaultView } = this.document;
    state.scrollLock = null;
    documentElement.style.overflow = scrollLock.rootOverflow;
    body.style.overflow = scrollLock.bodyOverflow;
    body.style.position = scrollLock.bodyPosition;
    body.style.top = scrollLock.bodyTop;
    body.style.width = scrollLock.bodyWidth;

    if (scrollLock.scrollPosition !== 0 || defaultView?.scrollY !== scrollLock.scrollPosition) {
      defaultView?.scrollTo(0, scrollLock.scrollPosition);
    }
    this.deleteDocumentStateIfUnused(state);
  }

  private getDocumentState(): DocumentInteractionState {
    const existingState = documentInteractionStates.get(this.document);
    if (existingState !== undefined) {
      return existingState;
    }

    const state: DocumentInteractionState = {
      scrollLock: null,
      inertOwnership: new Map(),
    };
    documentInteractionStates.set(this.document, state);
    return state;
  }

  private deleteDocumentStateIfUnused(state: DocumentInteractionState): void {
    if (state.scrollLock === null && state.inertOwnership.size === 0) {
      documentInteractionStates.delete(this.document);
    }
  }
}
