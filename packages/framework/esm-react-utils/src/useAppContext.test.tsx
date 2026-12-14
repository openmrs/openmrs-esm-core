import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { act, render, renderHook, screen } from '@testing-library/react';
import { registerContext, unregisterContext, updateContext } from '@openmrs/esm-context';
import { useAppContext } from './useAppContext';
import { useDefineAppContext } from './useDefineAppContext';

const namespace = 'test-context';

interface TestContext {
  value: string;
  count: number;
}

afterEach(() => {
  unregisterContext(namespace);
});

describe('useAppContext', () => {
  it('returns undefined when the namespace is not registered', () => {
    const { result } = renderHook(() => useAppContext<TestContext>(namespace));

    expect(result.current).toBeUndefined();
  });

  it('returns the currently-registered value on the very first render', () => {
    registerContext<TestContext>(namespace, { value: 'initial', count: 1 });

    const { result } = renderHook(() => useAppContext<TestContext>(namespace));

    expect(result.current).toEqual({ value: 'initial', count: 1 });
  });

  it('applies the selector on the first render', () => {
    registerContext<TestContext>(namespace, { value: 'initial', count: 5 });

    const { result } = renderHook(() => useAppContext<TestContext, number>(namespace, (state) => state?.count ?? 0));

    expect(result.current).toBe(5);
  });

  it('exposes a sibling useDefineAppContext value to the consumer after effects flush', () => {
    const Producer = () => {
      useDefineAppContext<TestContext>(namespace, { value: 'from-producer', count: 42 });
      return null;
    };

    const Consumer = () => {
      const ctx = useAppContext<TestContext>(namespace);
      return <div data-testid="consumer-value">{ctx ? `${ctx.value}:${ctx.count}` : 'UNDEFINED'}</div>;
    };

    render(
      <>
        <Producer />
        <Consumer />
      </>,
    );

    expect(screen.getByTestId('consumer-value')).toHaveTextContent('from-producer:42');
  });

  it('returns undefined in a consumer that stays mounted after the namespace owner unmounts', () => {
    // When the component that owns a namespace via useDefineAppContext
    // unmounts while a consumer is still mounted, the consumer must observe
    // undefined — not a frozen empty object that silently hides the absence.
    const Producer = () => {
      useDefineAppContext<TestContext>(namespace, { value: 'v', count: 1 });
      return null;
    };

    // memo stops the consumer re-rendering with its parent; a re-render resubscribes and hides a missed update.
    const Consumer = React.memo(() => {
      const ctx = useAppContext<TestContext>(namespace);
      return <div data-testid="consumer-value">{ctx ? `${ctx.value}:${ctx.count}` : 'UNDEFINED'}</div>;
    });

    const Host = ({ showProducer }: { showProducer: boolean }) => (
      <>
        {showProducer && <Producer />}
        <Consumer />
      </>
    );

    const { rerender } = render(<Host showProducer />);
    const consumerElement = screen.getByTestId('consumer-value');

    expect(consumerElement).toHaveTextContent('v:1');

    rerender(<Host showProducer={false} />);

    expect(screen.getByTestId('consumer-value')).toBe(consumerElement);
    expect(consumerElement).toHaveTextContent('UNDEFINED');
  });

  it('returns undefined to a consumer with a stable selector after the namespace owner unmounts', () => {
    const selectValue = (state: Readonly<TestContext> | null) => state?.value;

    const Producer = () => {
      useDefineAppContext<TestContext>(namespace, { value: 'v', count: 1 });
      return null;
    };

    const Consumer = () => {
      const value = useAppContext<TestContext, string | undefined>(namespace, selectValue);
      return <div data-testid="consumer-value">{value ?? 'UNDEFINED'}</div>;
    };

    const Host = ({ showProducer }: { showProducer: boolean }) => (
      <>
        {showProducer && <Producer />}
        <Consumer />
      </>
    );

    const { rerender } = render(<Host showProducer />);

    expect(screen.getByTestId('consumer-value')).toHaveTextContent('v');

    rerender(<Host showProducer={false} />);

    expect(screen.getByTestId('consumer-value')).toHaveTextContent('UNDEFINED');
  });

  it('does not show undefined while one owner hands the namespace to another in the same commit', () => {
    const OwnerA = () => {
      useDefineAppContext<TestContext>(namespace, { value: 'a', count: 1 });
      return null;
    };
    const OwnerB = () => {
      useDefineAppContext<TestContext>(namespace, { value: 'b', count: 2 });
      return null;
    };

    const seen: Array<string> = [];
    const Consumer = React.memo(() => {
      const ctx = useAppContext<TestContext>(namespace);
      const text = ctx ? `${ctx.value}:${ctx.count}` : 'UNDEFINED';
      seen.push(text);
      return <div data-testid="consumer-value">{text}</div>;
    });

    const Host = ({ owner }: { owner: 'a' | 'b' }) => (
      <>
        {owner === 'a' ? <OwnerA /> : <OwnerB />}
        <Consumer />
      </>
    );

    const { rerender } = render(<Host owner="a" />);
    seen.length = 0;

    rerender(<Host owner="b" />);

    expect(screen.getByTestId('consumer-value')).toHaveTextContent('b:2');
    expect(seen).not.toContain('UNDEFINED');
  });

  it('re-applies the selector when the underlying context updates', () => {
    registerContext<TestContext>(namespace, { value: 'a', count: 1 });

    const { result } = renderHook(() => useAppContext<TestContext, number>(namespace, (state) => state?.count ?? -1));

    expect(result.current).toBe(1);

    act(() => {
      updateContext<TestContext>(namespace, (state) => ({ ...state, count: 7 }));
    });

    expect(result.current).toBe(7);
  });
});
