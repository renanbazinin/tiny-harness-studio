import { isValidElement, type ErrorInfo, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  describeThrown,
  ErrorBoundary,
  ErrorFallback,
  resetKeysChanged,
  type ErrorBoundaryProps,
} from "../src/components/ErrorBoundary";
import { I18nProvider } from "../src/i18n/I18nProvider";

const INFO: ErrorInfo = { componentStack: "" };

/** A boundary instance outside React (setState replaced so calls can be checked). */
function boundary(props: ErrorBoundaryProps) {
  const instance = new ErrorBoundary(props);
  const setState = vi.fn();
  instance.setState = setState as unknown as ErrorBoundary["setState"];
  return { instance, setState };
}

describe("resetKeysChanged", () => {
  it("compares position by position with Object.is", () => {
    expect(resetKeysChanged(undefined, undefined)).toBe(false);
    expect(resetKeysChanged(undefined, [])).toBe(false);
    expect(resetKeysChanged([1, "a"], [1, "a"])).toBe(false);
    expect(resetKeysChanged([Number.NaN], [Number.NaN])).toBe(false);
    expect(resetKeysChanged([0], [-0])).toBe(true);
    expect(resetKeysChanged(["a"], ["b"])).toBe(true);
    expect(resetKeysChanged(["a"], ["a", "b"])).toBe(true);
    expect(resetKeysChanged([{}], [{}])).toBe(true);
  });
});

describe("describeThrown", () => {
  it("returns the raw message of anything thrown", () => {
    expect(describeThrown(new Error("boom"))).toBe("boom");
    expect(describeThrown(new TypeError(""))).toBe("TypeError");
    expect(describeThrown("plain")).toBe("plain");
    expect(describeThrown(null)).toBe("null");
    expect(describeThrown(undefined)).toBe("undefined");
    expect(describeThrown({ message: "shaped" })).toBe("shaped");
    expect(describeThrown(42)).toBe("42");
  });

  it("never throws", () => {
    const hostile = {
      get message(): string {
        throw new Error("getter");
      },
    };
    expect(describeThrown(hostile)).toBe("Unknown error");
    const noString = Object.create(null) as object;
    expect(describeThrown(noString)).toBe("Unknown error");
  });
});

describe("ErrorBoundary", () => {
  it("records any thrown value, including null", () => {
    expect(ErrorBoundary.getDerivedStateFromError(null)).toEqual({ hasError: true, error: null });
    const error = new Error("x");
    expect(ErrorBoundary.getDerivedStateFromError(error)).toEqual({ hasError: true, error });
  });

  it("renders its children until something fails", () => {
    const { instance } = boundary({ children: "child" });
    expect(instance.render()).toBe("child");
    expect(boundary({}).instance.render()).toBeNull();
  });

  it("renders the fallback render prop with the error and a reset", () => {
    const fallback = vi.fn((error: unknown, reset: () => void): ReactNode => {
      reset();
      return `fallback: ${describeThrown(error)}`;
    });
    const { instance, setState } = boundary({ children: "child", fallback });
    instance.state = { hasError: true, error: new Error("bad") };
    expect(instance.render()).toBe("fallback: bad");
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(setState).toHaveBeenCalledWith({ hasError: false, error: null });
  });

  it("renders the translated default fallback", () => {
    const { instance } = boundary({ children: "child" });
    instance.state = { hasError: true, error: new Error("kaput") };
    const node = instance.render();
    expect(isValidElement(node)).toBe(true);
    const html = renderToStaticMarkup(node as ReactElement);
    expect(html).toContain("Something went wrong");
    expect(html).toContain("kaput");
  });

  it("resets when the reset keys change, only after an error", () => {
    const { instance, setState } = boundary({ resetKeys: ["minimal"] });
    instance.componentDidUpdate({ resetKeys: ["nerd"] });
    expect(setState).not.toHaveBeenCalled();
    instance.state = { hasError: true, error: "x" };
    instance.componentDidUpdate({ resetKeys: ["minimal"] });
    expect(setState).not.toHaveBeenCalled();
    instance.componentDidUpdate({ resetKeys: ["nerd"] });
    expect(setState).toHaveBeenCalledWith({ hasError: false, error: null });
  });

  it("reports errors and ignores a failing logger", () => {
    const onError = vi.fn();
    boundary({ onError }).instance.componentDidCatch("e", INFO);
    expect(onError).toHaveBeenCalledWith("e", INFO);
    const throwing = boundary({
      onError: () => {
        throw new Error("logger down");
      },
    }).instance;
    expect(() => throwing.componentDidCatch("e", INFO)).not.toThrow();
    expect(() => boundary({}).instance.componentDidCatch("e", INFO)).not.toThrow();
  });
});

describe("ErrorFallback", () => {
  it("is an alert with the raw detail kept left-to-right", () => {
    const html = renderToStaticMarkup(<ErrorFallback error={new Error("boom")} onReset={() => {}} />);
    expect(html).toContain('role="alert"');
    expect(html).toContain('dir="ltr"');
    expect(html).toContain("boom");
    expect(html).toContain("Try again");
    expect(html).toContain("Details");
  });

  it("is translated (Hebrew)", () => {
    const html = renderToStaticMarkup(
      <I18nProvider initialLocale="he">
        <ErrorFallback error={new Error("boom")} onReset={() => {}} />
      </I18nProvider>,
    );
    expect(html).toContain("משהו השתבש");
    expect(html).toContain("לנסות שוב");
    expect(html).toContain("פרטים");
    expect(html).not.toContain("Something went wrong");
  });

  it("is translated (Arabic and Russian)", () => {
    const ar = renderToStaticMarkup(
      <I18nProvider initialLocale="ar">
        <ErrorFallback error="x" onReset={() => {}} />
      </I18nProvider>,
    );
    expect(ar).not.toContain("Something went wrong");
    expect(ar).toContain("التفاصيل");
    const ru = renderToStaticMarkup(
      <I18nProvider initialLocale="ru">
        <ErrorFallback error="x" onReset={() => {}} />
      </I18nProvider>,
    );
    expect(ru).toContain("Что-то пошло не так");
  });

  it("omits the details when there is nothing to show", () => {
    const html = renderToStaticMarkup(<ErrorFallback error="" onReset={() => {}} />);
    expect(html).not.toContain("<details>");
  });
});
