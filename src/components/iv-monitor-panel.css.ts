// src/components/iv-monitor-panel.css.ts

import { style, styleVariants } from '@vanilla-extract/css';
import { vars } from '../theme.css';

export const root = style({
    display: 'flex',
    flexDirection: 'column',
    height: '100%',
    minHeight: 0,
    overflow: 'hidden',
    background: vars.color.panel,
});

export const toolbar = style({
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: vars.space.sm,
    padding: `${vars.space.xs} ${vars.space.sm}`,
    borderBottom: `1px solid ${vars.color.border}`,
    background: vars.color.panelRaised,
    flexShrink: 0,
});

export const sessionGroup = style({
    display: 'inline-flex',
    alignItems: 'center',
    border: `1px solid ${vars.color.border}`,
    borderRadius: vars.radius.sm,
    overflow: 'hidden',
    background: vars.color.inset,
});

export const sessionBtn = styleVariants({
    active: {
        border: 'none',
        padding: '3px 8px',
        fontFamily: vars.font.display,
        fontSize: '0.68rem',
        fontWeight: 600,
        cursor: 'pointer',
        background: vars.color.accentDim,
        color: vars.color.accent,
    },
    normal: {
        border: 'none',
        padding: '3px 8px',
        fontFamily: vars.font.display,
        fontSize: '0.68rem',
        fontWeight: 500,
        cursor: 'pointer',
        background: 'transparent',
        color: vars.color.mutedForeground,
        ':hover': {
            color: vars.color.foreground,
            background: vars.color.muted,
        },
    },
});

export const atmBadge = style({
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    padding: '2px 8px',
    borderRadius: vars.radius.sm,
    background: vars.color.muted,
    border: `1px solid ${vars.color.border}`,
    fontFamily: vars.font.mono,
    fontSize: '0.7rem',
    color: vars.color.foreground,
    whiteSpace: 'nowrap',
});

export const toolbarRight = style({
    marginLeft: 'auto',
    display: 'flex',
    alignItems: 'center',
    gap: vars.space.xs,
});

const soundBtnBase = {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '26px',
    height: '26px',
    borderRadius: vars.radius.sm,
    border: `1px solid ${vars.color.border}`,
    cursor: 'pointer',
    padding: 0,
    flexShrink: 0,
};

export const soundBtn = styleVariants({
    active: {
        ...soundBtnBase,
        background: vars.color.accentDim,
        borderColor: vars.color.accent,
        color: vars.color.accent,
    },
    muted: {
        ...soundBtnBase,
        background: 'transparent',
        color: vars.color.mutedForeground,
        ':hover': {
            color: vars.color.foreground,
            background: vars.color.muted,
        },
    },
});

export const summaryGrid = style({
    display: 'grid',
    gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
    gap: vars.space.xs,
    padding: `${vars.space.xs} ${vars.space.sm}`,
    borderBottom: `1px solid ${vars.color.border}`,
    flexShrink: 0,
    '@media': {
        '(max-width: 560px)': {
            gridTemplateColumns: '1fr',
        },
    },
});

export const card = style({
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    padding: `${vars.space.xs} ${vars.space.sm}`,
    background: vars.color.inset,
    border: `1px solid ${vars.color.border}`,
    borderRadius: vars.radius.sm,
    minWidth: 0,
});

export const cardLabel = style({
    fontFamily: vars.font.display,
    fontSize: '0.65rem',
    fontWeight: 600,
    color: vars.color.mutedForeground,
    letterSpacing: '0.03em',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
});

export const cardRow = style({
    display: 'flex',
    alignItems: 'baseline',
    gap: vars.space.xs,
    flexWrap: 'wrap',
});

export const cardValue = style({
    fontFamily: vars.font.mono,
    fontVariantNumeric: 'tabular-nums',
    fontSize: '0.92rem',
    fontWeight: 700,
    color: vars.color.foreground,
});

export const cardSub = style({
    fontFamily: vars.font.mono,
    fontVariantNumeric: 'tabular-nums',
    fontSize: '0.7rem',
    color: vars.color.mutedForeground,
});

const regimeBase = {
    display: 'flex',
    alignItems: 'center',
    gap: vars.space.sm,
    padding: `4px ${vars.space.sm}`,
    borderBottom: `1px solid ${vars.color.border}`,
    borderLeftWidth: '3px',
    borderLeftStyle: 'solid' as const,
    fontSize: '0.72rem',
    flexShrink: 0,
    flexWrap: 'wrap' as const,
};

export const regimeBar = styleVariants({
    breakout: {
        ...regimeBase,
        background: vars.color.upDim,
        borderLeftColor: vars.color.up,
    },
    panic: {
        ...regimeBase,
        background: vars.color.downDim,
        borderLeftColor: vars.color.down,
    },
    squeeze: {
        ...regimeBase,
        background: vars.color.accentDim,
        borderLeftColor: vars.color.accent,
    },
    crush: {
        ...regimeBase,
        background: vars.color.muted,
        borderLeftColor: vars.color.amber,
    },
    neutral: {
        ...regimeBase,
        background: vars.color.panelRaised,
        borderLeftColor: vars.color.borderBright,
    },
});

export const regimeBadge = style({
    fontFamily: vars.font.display,
    fontWeight: 700,
    fontSize: '0.72rem',
    color: vars.color.foreground,
    whiteSpace: 'nowrap',
});

export const regimeHint = style({
    color: vars.color.mutedForeground,
    fontSize: '0.7rem',
    minWidth: 0,
    flex: 1,
});

export const volTag = style({
    padding: '1px 6px',
    borderRadius: vars.radius.sm,
    background: vars.color.amber,
    color: '#0a0c10',
    fontFamily: vars.font.display,
    fontSize: '0.65rem',
    fontWeight: 700,
    whiteSpace: 'nowrap',
});

export const oppBar = styleVariants({
    bull: {
        display: 'flex',
        flexDirection: 'column',
        gap: '4px',
        padding: `5px ${vars.space.sm}`,
        borderBottom: `1px solid ${vars.color.border}`,
        borderLeft: `3px solid ${vars.color.up}`,
        background: vars.color.upDim,
        flexShrink: 0,
    },
    bear: {
        display: 'flex',
        flexDirection: 'column',
        gap: '4px',
        padding: `5px ${vars.space.sm}`,
        borderBottom: `1px solid ${vars.color.border}`,
        borderLeft: `3px solid ${vars.color.down}`,
        background: vars.color.downDim,
        flexShrink: 0,
    },
    neutral: {
        display: 'flex',
        flexDirection: 'column',
        gap: '4px',
        padding: `5px ${vars.space.sm}`,
        borderBottom: `1px solid ${vars.color.border}`,
        borderLeft: `3px solid ${vars.color.borderBright}`,
        background: vars.color.inset,
        flexShrink: 0,
    },
});

export const oppHeader = style({
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: vars.space.xs,
});

export const biasPill = styleVariants({
    bull: {
        padding: '1px 6px',
        borderRadius: vars.radius.sm,
        background: vars.color.up,
        color: '#ffffff',
        fontFamily: vars.font.display,
        fontSize: '0.65rem',
        fontWeight: 700,
        whiteSpace: 'nowrap',
    },
    bear: {
        padding: '1px 6px',
        borderRadius: vars.radius.sm,
        background: vars.color.down,
        color: '#ffffff',
        fontFamily: vars.font.display,
        fontSize: '0.65rem',
        fontWeight: 700,
        whiteSpace: 'nowrap',
    },
    neutral: {
        padding: '1px 6px',
        borderRadius: vars.radius.sm,
        background: vars.color.muted,
        color: vars.color.mutedForeground,
        border: `1px solid ${vars.color.borderBright}`,
        fontFamily: vars.font.display,
        fontSize: '0.65rem',
        fontWeight: 700,
        whiteSpace: 'nowrap',
    },
});

export const oppTitle = style({
    fontFamily: vars.font.display,
    fontSize: '0.73rem',
    fontWeight: 700,
    color: vars.color.foreground,
});

export const oppStrength = style({
    fontFamily: vars.font.mono,
    fontSize: '0.65rem',
    letterSpacing: '1px',
    color: vars.color.amber,
});

export const oppScore = style({
    padding: '1px 6px',
    borderRadius: vars.radius.sm,
    background: vars.color.panel,
    border: `1px solid ${vars.color.border}`,
    fontFamily: vars.font.mono,
    fontVariantNumeric: 'tabular-nums',
    fontSize: '0.65rem',
    fontWeight: 600,
    color: vars.color.foreground,
    whiteSpace: 'nowrap',
});

export const oppPending = style({
    padding: '1px 6px',
    borderRadius: vars.radius.sm,
    background: 'rgba(224, 164, 60, 0.14)',
    border: `1px solid ${vars.color.amber}`,
    fontFamily: vars.font.display,
    fontSize: '0.64rem',
    fontWeight: 600,
    color: vars.color.amber,
    whiteSpace: 'nowrap',
});

export const oppAction = style({
    fontSize: '0.71rem',
    color: vars.color.foreground,
    fontWeight: 500,
});

export const oppMetaRow = style({
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '4px',
});

export const oppReasonTag = style({
    padding: '1px 5px',
    borderRadius: vars.radius.sm,
    background: vars.color.panel,
    border: `1px solid ${vars.color.border}`,
    fontFamily: vars.font.mono,
    fontSize: '0.65rem',
    color: vars.color.mutedForeground,
    whiteSpace: 'nowrap',
});

export const oppCaution = style({
    fontSize: '0.66rem',
    color: vars.color.mutedForeground,
    marginLeft: 'auto',
});

export const oppLinks = style({
    marginLeft: 'auto',
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
});

export const oppLinkBtn = style({
    border: `1px solid ${vars.color.borderBright}`,
    borderRadius: vars.radius.sm,
    background: vars.color.panel,
    color: vars.color.foreground,
    fontFamily: vars.font.mono,
    fontSize: '0.65rem',
    padding: '1px 6px',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    ':hover': {
        borderColor: vars.color.accent,
        color: vars.color.accent,
    },
});

export const eventList = style({
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '4px',
    paddingTop: '2px',
    borderTop: `1px dashed ${vars.color.border}`,
});

export const eventChip = style({
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    padding: '1px 5px',
    borderRadius: vars.radius.sm,
    background: vars.color.panelRaised,
    border: `1px solid ${vars.color.border}`,
    fontFamily: vars.font.mono,
    fontSize: '0.63rem',
    color: vars.color.mutedForeground,
    whiteSpace: 'nowrap',
});

export const chartWrap = style({
    position: 'relative',
    flex: 1,
    minHeight: '190px',
    borderBottom: `1px solid ${vars.color.border}`,
    background: vars.color.panel,
});

export const chartCanvas = style({
    width: '100%',
    height: '100%',
});

export const chartLegend = style({
    position: 'absolute',
    top: '6px',
    left: '8px',
    zIndex: 2,
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: vars.space.sm,
    pointerEvents: 'none',
    fontFamily: vars.font.mono,
    fontSize: '0.68rem',
    color: vars.color.mutedForeground,
    background: 'rgba(10, 12, 16, 0.55)',
    padding: '2px 6px',
    borderRadius: vars.radius.sm,
});

export const legendDot = style({
    display: 'inline-block',
    width: '8px',
    height: '2px',
    marginRight: '4px',
    verticalAlign: 'middle',
});

export const atmPriceLabel = style({
    position: 'absolute',
    left: '6px',
    zIndex: 2,
    display: 'none',
    transform: 'translateY(-50%)',
    pointerEvents: 'none',
    fontFamily: vars.font.mono,
    fontVariantNumeric: 'tabular-nums',
    fontSize: '0.64rem',
    fontWeight: 600,
    lineHeight: 1.2,
    padding: '1px 5px',
    borderRadius: vars.radius.sm,
    color: vars.color.amber,
    background: vars.color.panelRaised,
    border: `1px solid ${vars.color.amber}`,
    whiteSpace: 'nowrap',
});

export const tableWrap = style({
    flexShrink: 0,
    maxHeight: '42%',
    overflowY: 'auto',
    background: vars.color.panel,
});

export const table = style({
    width: '100%',
    borderCollapse: 'collapse',
    fontFamily: vars.font.mono,
    fontVariantNumeric: 'tabular-nums',
    fontSize: '0.72rem',
});

export const th = style({
    position: 'sticky',
    top: 0,
    zIndex: 1,
    padding: '4px 6px',
    textAlign: 'right',
    fontFamily: vars.font.display,
    fontSize: '0.66rem',
    fontWeight: 600,
    color: vars.color.mutedForeground,
    background: vars.color.panelRaised,
    borderBottom: `1px solid ${vars.color.border}`,
    whiteSpace: 'nowrap',
});

export const thCenter = style([
    th,
    {
        textAlign: 'center',
    },
]);

export const td = style({
    padding: '4px 6px',
    textAlign: 'right',
    borderBottom: `1px solid ${vars.color.border}`,
    color: vars.color.foreground,
    whiteSpace: 'nowrap',
});

export const atmRow = style({
    background: vars.color.accentDim,
});

export const strikeCell = style([
    td,
    {
        textAlign: 'center',
        fontWeight: 700,
        background: vars.color.inset,
        borderLeft: `1px solid ${vars.color.border}`,
        borderRight: `1px solid ${vars.color.border}`,
    },
]);

export const clickableCell = style([
    td,
    {
        cursor: 'pointer',
        ':hover': {
            background: vars.color.muted,
            color: vars.color.accent,
        },
    },
]);

export const empty = style({
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    height: '100%',
    padding: vars.space.md,
});
