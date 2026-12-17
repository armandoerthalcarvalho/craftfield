export function installCanvasStub(): () => void {
  const globalObj = globalThis as Record<string, unknown>;
  const prevDocument = globalObj.document;

  const fakeCtx = {
    createRadialGradient() {
      return { addColorStop() {} };
    },
    fillStyle: '',
    fillRect() {},
  };

  globalObj.document = {
    createElement(tag: string) {
      if (tag !== 'canvas') return {};
      return {
        width: 64,
        height: 64,
        getContext() {
          return fakeCtx;
        },
      };
    },
  };

  return () => {
    if (prevDocument === undefined) {
      delete globalObj.document;
    } else {
      globalObj.document = prevDocument;
    }
  };
}
