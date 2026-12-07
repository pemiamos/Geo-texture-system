// shpjs reads the browser global while parsing shapefiles. Node tests set it before that import.
(globalThis as typeof globalThis & { self: typeof globalThis }).self = globalThis;
