// jsdom provides no dimensions. React Flow keeps unmeasured nodes hidden.
export function installPatchbayTestLayout() {
    const previousObserver = global.ResizeObserver;
    beforeEach(() => {
        global.ResizeObserver = class PatchbayResizeObserver extends previousObserver {
            constructor(callback) {
                super();
                this.callback = callback;
            }

            observe(target) {
                if (!target.matches('.react-flow__node')) return;
                Object.defineProperties(target, {
                    offsetWidth: { configurable: true, value: 380 },
                    offsetHeight: { configurable: true, value: 100 }
                });
                queueMicrotask(() => { if (target.isConnected) this.callback([{ target }]); });
            }
        };
    });
    afterEach(() => { global.ResizeObserver = previousObserver; });
}
