import { Fragment, useCallback, useLayoutEffect, useRef, type ComponentPropsWithoutRef } from 'react';
import { locateRuleLinks, type RuleLink } from '../shared/ruleLinks';

type Props = Pick<ComponentPropsWithoutRef<'textarea'>, 'id' | 'rows' | 'onBlur' | 'onChange'> & {
  value: string;
  links?: readonly RuleLink[];
  inputRef?(input: HTMLTextAreaElement | null): void;
};

// The preview paints only the decoration, using the native editor's text metrics.
const textMetrics = [
  'fontFamily', 'fontSize', 'fontStyle', 'fontWeight', 'fontStretch', 'fontVariant', 'lineHeight',
  'letterSpacing', 'wordSpacing', 'textAlign', 'textIndent', 'textTransform', 'textRendering', 'direction',
  'tabSize', 'whiteSpace', 'overflowWrap', 'wordBreak', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
] as const;

export const RuleStatementTextarea = ({ value, links, inputRef, ...props }: Props) => {
  const textarea = useRef<HTMLTextAreaElement>(null);
  const clip = useRef<HTMLDivElement>(null);
  const mirror = useRef<HTMLDivElement>(null);
  const visibleLinks = locateRuleLinks(value, links);
  const hasLinks = visibleLinks.length > 0;

  const syncScroll = useCallback(() => {
    const field = textarea.current;
    if (!field || !mirror.current) return;
    mirror.current.style.transform = `translate(${-field.scrollLeft}px, ${-field.scrollTop}px)`;
  }, []);

  const syncLayout = useCallback(() => {
    const field = textarea.current;
    if (!field || !clip.current || !mirror.current) return;
    const { style } = clip.current;
    style.top = `${field.clientTop}px`;
    style.left = `${field.clientLeft}px`;
    style.width = `${field.clientWidth}px`;
    style.height = `${field.clientHeight}px`;
    const fieldStyle = window.getComputedStyle(field);
    for (const key of textMetrics) mirror.current.style[key] = fieldStyle[key];
    syncScroll();
  }, [syncScroll]);

  useLayoutEffect(syncLayout, [hasLinks, syncLayout, value]);
  useLayoutEffect(() => {
    const field = textarea.current;
    if (!hasLinks || !field || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(syncLayout);
    observer.observe(field);
    return () => observer.disconnect();
  }, [hasLinks, syncLayout]);

  let cursor = 0;
  return <div className="rule-statement-editor">
    <textarea {...props} ref={node => { textarea.current = node; inputRef?.(node); }} value={value} onScroll={syncScroll} />
    {hasLinks && <div ref={clip} className="rule-statement-preview" aria-hidden="true">
      <div ref={mirror} className="rule-statement-preview-text">
        {visibleLinks.map(({ start, text }) => {
          const before = value.slice(cursor, start);
          cursor = start + text.length;
          return <Fragment key={start}>{before}<span className="rule-statement-related">{text}</span></Fragment>;
        })}{value.slice(cursor)}
      </div>
    </div>}
  </div>;
};
