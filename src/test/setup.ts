import "@testing-library/jest-dom/vitest";

// jsdom has no layout APIs; stub the ones components touch.
Element.prototype.scrollTo ??= function () {};

import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";
afterEach(() => cleanup());

// No canvas in jsdom; the meter checks for a null context and skips drawing.
HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"];
