import { ModalInteractionController } from './modal-interaction-controller';

describe('ModalInteractionController', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('activates and restores idempotently while preserving prior inert values', () => {
    const root = document.createElement('div');
    const host = document.createElement('section');
    const previouslyInert = document.createElement('main');
    const newlyInert = document.createElement('aside');
    previouslyInert.setAttribute('inert', 'persisted');
    root.append(previouslyInert, host, newlyInert);
    document.body.append(root);
    const controller = new ModalInteractionController(document, host);

    try {
      controller.activate();
      controller.activate();

      expect(previouslyInert.getAttribute('inert')).toBe('persisted');
      expect(newlyInert.getAttribute('inert')).toBe('');

      controller.restore();
      controller.restore();

      expect(previouslyInert.getAttribute('inert')).toBe('persisted');
      expect(newlyInert.hasAttribute('inert')).toBe(false);
    } finally {
      controller.restore();
      root.remove();
    }
  });

  it.each([
    ['LIFO', 'second'],
    ['non-LIFO', 'first'],
  ] as const)(
    'shares scroll ownership across controllers with %s teardown',
    (_teardownOrder, firstControllerToRestore) => {
      const previousRootOverflow = document.documentElement.style.overflow;
      const previousBodyOverflow = document.body.style.overflow;
      const previousBodyPosition = document.body.style.position;
      const previousBodyTop = document.body.style.top;
      const previousBodyWidth = document.body.style.width;
      const firstHost = document.createElement('section');
      const secondHost = document.createElement('section');
      document.body.append(firstHost, secondHost);
      const scrollY = vi.spyOn(window, 'scrollY', 'get').mockReturnValue(470);
      const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
      const firstController = new ModalInteractionController(document, firstHost, {
        manageExternalInert: false,
      });
      const secondController = new ModalInteractionController(document, secondHost, {
        manageExternalInert: false,
      });
      const firstRestore =
        firstControllerToRestore === 'first' ? firstController : secondController;
      const finalRestore =
        firstControllerToRestore === 'first' ? secondController : firstController;

      try {
        document.documentElement.style.overflow = 'clip';
        document.body.style.overflow = 'scroll';
        document.body.style.position = 'relative';
        document.body.style.top = '2px';
        document.body.style.width = '80%';

        firstController.activate();
        secondController.activate();

        expect(document.documentElement.style.overflow).toBe('hidden');
        expect(document.body.style.overflow).toBe('hidden');
        expect(document.body.style.position).toBe('fixed');
        expect(document.body.style.top).toBe('-470px');
        expect(document.body.style.width).toBe('100%');

        firstRestore.restore();

        expect(document.documentElement.style.overflow).toBe('hidden');
        expect(document.body.style.overflow).toBe('hidden');
        expect(document.body.style.position).toBe('fixed');
        expect(document.body.style.top).toBe('-470px');
        expect(document.body.style.width).toBe('100%');
        expect(scrollTo).not.toHaveBeenCalled();

        finalRestore.restore();

        expect(document.documentElement.style.overflow).toBe('clip');
        expect(document.body.style.overflow).toBe('scroll');
        expect(document.body.style.position).toBe('relative');
        expect(document.body.style.top).toBe('2px');
        expect(document.body.style.width).toBe('80%');
        expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 470);
      } finally {
        firstController.restore();
        secondController.restore();
        firstHost.remove();
        secondHost.remove();
        document.documentElement.style.overflow = previousRootOverflow;
        document.body.style.overflow = previousBodyOverflow;
        document.body.style.position = previousBodyPosition;
        document.body.style.top = previousBodyTop;
        document.body.style.width = previousBodyWidth;
        scrollY.mockRestore();
        scrollTo.mockRestore();
      }
    },
  );

  it.each([
    ['LIFO', 'second'],
    ['non-LIFO', 'first'],
  ] as const)(
    'shares inert ownership and restores prior values after %s teardown',
    (_teardownOrder, firstControllerToRestore) => {
      const root = document.createElement('div');
      const modalArea = document.createElement('div');
      const firstHost = document.createElement('section');
      const secondHost = document.createElement('section');
      const previouslyInert = document.createElement('main');
      const newlyInert = document.createElement('aside');
      previouslyInert.setAttribute('inert', 'persisted');
      modalArea.append(firstHost, secondHost);
      root.append(previouslyInert, modalArea, newlyInert);
      document.body.append(root);
      const firstController = new ModalInteractionController(document, firstHost);
      const secondController = new ModalInteractionController(document, secondHost);
      const firstRestore =
        firstControllerToRestore === 'first' ? firstController : secondController;
      const finalRestore =
        firstControllerToRestore === 'first' ? secondController : firstController;

      try {
        firstController.activate();
        secondController.activate();

        expect(previouslyInert.getAttribute('inert')).toBe('persisted');
        expect(newlyInert.getAttribute('inert')).toBe('');

        firstRestore.restore();

        expect(previouslyInert.getAttribute('inert')).toBe('persisted');
        expect(newlyInert.getAttribute('inert')).toBe('');

        finalRestore.restore();

        expect(previouslyInert.getAttribute('inert')).toBe('persisted');
        expect(newlyInert.hasAttribute('inert')).toBe(false);
      } finally {
        firstController.restore();
        secondController.restore();
        root.remove();
      }
    },
  );

  it('preserves prior scroll styles and restores the captured scroll position once', () => {
    const previousRootOverflow = document.documentElement.style.overflow;
    const previousBodyOverflow = document.body.style.overflow;
    const previousBodyPosition = document.body.style.position;
    const previousBodyTop = document.body.style.top;
    const previousBodyWidth = document.body.style.width;
    const host = document.createElement('section');
    document.body.append(host);
    const scrollY = vi.spyOn(window, 'scrollY', 'get').mockReturnValue(470);
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const controller = new ModalInteractionController(document, host);

    try {
      document.documentElement.style.overflow = 'clip';
      document.body.style.overflow = 'scroll';
      document.body.style.position = 'relative';
      document.body.style.top = '2px';
      document.body.style.width = '80%';

      controller.activate();
      controller.activate();

      expect(document.documentElement.style.overflow).toBe('hidden');
      expect(document.body.style.overflow).toBe('hidden');
      expect(document.body.style.position).toBe('fixed');
      expect(document.body.style.top).toBe('-470px');
      expect(document.body.style.width).toBe('100%');

      controller.restore();
      controller.restore();

      expect(document.documentElement.style.overflow).toBe('clip');
      expect(document.body.style.overflow).toBe('scroll');
      expect(document.body.style.position).toBe('relative');
      expect(document.body.style.top).toBe('2px');
      expect(document.body.style.width).toBe('80%');
      expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 470);
    } finally {
      controller.restore();
      host.remove();
      document.documentElement.style.overflow = previousRootOverflow;
      document.body.style.overflow = previousBodyOverflow;
      document.body.style.position = previousBodyPosition;
      document.body.style.top = previousBodyTop;
      document.body.style.width = previousBodyWidth;
      scrollY.mockRestore();
      scrollTo.mockRestore();
    }
  });
});
