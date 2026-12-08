// shpjs reads the browser global while parsing shapefiles. Node tests set it before that import.
Object.defineProperty(globalThis, "self", { value: globalThis, configurable: true });
