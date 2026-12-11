// src/components/iv-monitor-panel.css.ts

import { style, styleVariants } from '@vanilla-extract/css';
import { vars } from '../theme.css';
import { tint } from '../ui/tint';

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
    gap: vars.space[4],
    padding: `${vars.space[2]} ${vars.space[4]}`,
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
        padding: `${vars.space[1]} ${vars.space[4]}`,
        fontFamily: vars.font.display,
        fontSize: vars.fontSize[1],
        fontWeight: 600,
        cursor: 'pointer',
        background: vars.color.accentDim,
        color: vars.color.accent,
    },
    normal: {
        border: 'none',
        padding: `${vars.space[1]} ${vars.space[4]}`,
        fontFamily: vars.font.display,
        fontSize: vars.fontSize[1],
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
    gap: vars.space[2],
    padding: `${vars.space[1]} ${vars.space[4]}`,
    borderRadius: vars.radius.sm,
    background: vars.color.muted,
    border: `1px solid ${vars.color.border}`,
    fontFamily: vars.font.mono,
    fontSize: vars.fontSize[2],
    color: vars.color.foreground,
    whiteSpace: 'nowrap',
});

export const toolbarRight = style({
    marginLeft: 'auto',
    display: 'flex',
    alignItems: 'center',
    gap: vars.space[2],
});

const soundBtnBase = {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: vars.controlHeight.sm,
    height: vars.controlHeight.sm,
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
    gap: vars.space[2],
    padding: `${vars.space[2]} ${vars.space[4]}`,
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
    gap: vars.space[1],
    padding: `${vars.space[2]} ${vars.space[4]}`,
    background: vars.color.inset,
    border: `1px solid ${vars.color.border}`,
    borderRadius: vars.radius.sm,
    minWidth: 0,
});

export const cardLabel = style({
    fontFamily: vars.font.display,
    fontSize: vars.fontSize[1],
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
    gap: vars.space[2],
    flexWrap: 'wrap',
});

export const cardValue = style({
    fontFamily: vars.font.mono,
    fontVariantNumeric: 'tabular-nums',
    fontSize: vars.fontSize[5],
    fontWeight: 700,
    color: vars.color.foreground,
});

export const cardSub = style({
    fontFamily: vars.font.mono,
    fontVariantNumeric: 'tabular-nums',
    fontSize: vars.fontSize[2],
    color: vars.color.mutedForeground,
});

const regimeBase = {
    display: 'flex',
    alignItems: 'center',
    gap: vars.space[4],
    padding: `${vars.space[2]} ${vars.space[4]}`,
    borderBottom: `1px solid ${vars.color.border}`,
    borderLeftWidth: '3px',
    borderLeftStyle: 'solid' as const,
    fontSize: vars.fontSize[2],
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
        borderLeftColor: vars.color.warning,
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
    fontSize: vars.fontSize[2],
    color: vars.color.foreground,
    whiteSpace: 'nowrap',
});

export const regimeHint = style({
    color: vars.color.mutedForeground,
    fontSize: vars.fontSize[2],
    minWidth: 0,
    flex: 1,
});

export const volTag = style({
    padding: `${vars.space[1]} ${vars.space[3]}`,
    borderRadius: vars.radius.sm,
    background: vars.color.warning,
    color: vars.color.warningSolidForeground,
    fontFamily: vars.font.display,
    fontSize: vars.fontSize[1],
    fontWeight: 700,
    whiteSpace: 'nowrap',
});

export const oppBar = styleVariants({
    bull: {
        display: 'flex',
        flexDirection: 'column',
        gap: vars.space[2],
        padding: `${vars.space[2]} ${vars.space[4]}`,
        borderBottom: `1px solid ${vars.color.border}`,
        borderLeft: `3px solid ${vars.color.up}`,
        background: vars.color.upDim,
        flexShrink: 0,
    },
    bear: {
        display: 'flex',
        flexDirection: 'column',
        gap: vars.space[2],
        padding: `${vars.space[2]} ${vars.space[4]}`,
        borderBottom: `1px solid ${vars.color.border}`,
        borderLeft: `3px solid ${vars.color.down}`,
        background: vars.color.downDim,
        flexShrink: 0,
    },
    neutral: {
        display: 'flex',
        flexDirection: 'column',
        gap: vars.space[2],
        padding: `${vars.space[2]} ${vars.space[4]}`,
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
    gap: vars.space[2],
});

export const biasPill = styleVariants({
    bull: {
        padding: `${vars.space[1]} ${vars.space[3]}`,
        borderRadius: vars.radius.sm,
        background: vars.color.upSolid,
        color: vars.color.upForeground,
        fontFamily: vars.font.display,
        fontSize: vars.fontSize[1],
        fontWeight: 700,
        whiteSpace: 'nowrap',
    },
    bear: {
        padding: `${vars.space[1]} ${vars.space[3]}`,
        borderRadius: vars.radius.sm,
        background: vars.color.downSolid,
        color: vars.color.downForeground,
        fontFamily: vars.font.display,
        fontSize: vars.fontSize[1],
        fontWeight: 700,
        whiteSpace: 'nowrap',
    },
    neutral: {
        padding: `${vars.space[1]} ${vars.space[3]}`,
        borderRadius: vars.radius.sm,
        background: vars.color.muted,
        color: vars.color.mutedForeground,
        border: `1px solid ${vars.color.borderBright}`,
        fontFamily: vars.font.display,
        fontSize: vars.fontSize[1],
        fontWeight: 700,
        whiteSpace: 'nowrap',
    },
});

export const oppTitle = style({
    fontFamily: vars.font.display,
    fontSize: vars.fontSize[2],
    fontWeight: 700,
    color: vars.color.foreground,
});

export const oppStrength = style({
    fontFamily: vars.font.mono,
    fontSize: vars.fontSize[1],
    letterSpacing: '1px',
    color: vars.color.warning,
});

export const oppScore = style({
    padding: `${vars.space[1]} ${vars.space[3]}`,
    borderRadius: vars.radius.sm,
    background: vars.color.panel,
    border: `1px solid ${vars.color.border}`,
    fontFamily: vars.font.mono,
    fontVariantNumeric: 'tabular-nums',
    fontSize: vars.fontSize[1],
    fontWeight: 600,
    color: vars.color.foreground,
    whiteSpace: 'nowrap',
});

export const oppPending = style({
    padding: `${vars.space[1]} ${vars.space[3]}`,
    borderRadius: vars.radius.sm,
    background: vars.color.warningBg,
    border: `1px solid ${vars.color.warning}`,
    fontFamily: vars.font.display,
    fontSize: vars.fontSize[1],
    fontWeight: 600,
    color: vars.color.warning,
    whiteSpace: 'nowrap',
});

export const oppAction = style({
    fontSize: vars.fontSize[2],
    color: vars.color.foreground,
    fontWeight: 500,
});

export const oppMetaRow = style({
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: vars.space[2],
});

export const oppReasonTag = style({
    padding: `${vars.space[1]} ${vars.space[2]}`,
    borderRadius: vars.radius.sm,
    background: vars.color.panel,
    border: `1px solid ${vars.color.border}`,
    fontFamily: vars.font.mono,
    fontSize: vars.fontSize[1],
    color: vars.color.mutedForeground,
    whiteSpace: 'nowrap',
});

export const oppCaution = style({
    fontSize: vars.fontSize[1],
    color: vars.color.mutedForeground,
    marginLeft: 'auto',
});

export const oppLinks = style({
    marginLeft: 'auto',
    display: 'flex',
    alignItems: 'center',
    gap: vars.space[2],
});

export const oppLinkBtn = style({
    border: `1px solid ${vars.color.borderBright}`,
    borderRadius: vars.radius.sm,
    background: vars.color.panel,
    color: vars.color.foreground,
    fontFamily: vars.font.mono,
    fontSize: vars.fontSize[1],
    padding: `${vars.space[1]} ${vars.space[3]}`,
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
    gap: vars.space[2],
    paddingTop: vars.space[1],
    borderTop: `1px dashed ${vars.color.border}`,
});

export const eventChip = style({
    display: 'inline-flex',
    alignItems: 'center',
    gap: vars.space[2],
    padding: `${vars.space[1]} ${vars.space[2]}`,
    borderRadius: vars.radius.sm,
    background: vars.color.panelRaised,
    border: `1px solid ${vars.color.border}`,
    fontFamily: vars.font.mono,
    fontSize: vars.fontSize[1],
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
    gap: vars.space[4],
    pointerEvents: 'none',
    fontFamily: vars.font.mono,
    fontSize: vars.fontSize[1],
    color: vars.color.mutedForeground,
    background: tint('panel', 0.55),
    padding: `${vars.space[1]} ${vars.space[3]}`,
    borderRadius: vars.radius.sm,
});

export const legendDot = style({
    display: 'inline-block',
    width: '8px',
    height: '2px',
    marginRight: vars.space[2],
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
    fontSize: vars.fontSize[1],
    fontWeight: 600,
    lineHeight: 1.2,
    padding: `${vars.space[1]} ${vars.space[2]}`,
    borderRadius: vars.radius.sm,
    color: vars.color.warning,
    background: vars.color.panelRaised,
    border: `1px solid ${vars.color.warning}`,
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
    fontSize: vars.fontSize[2],
});

export const th = style({
    position: 'sticky',
    top: 0,
    zIndex: 1,
    padding: `${vars.space[2]} ${vars.space[3]}`,
    textAlign: 'right',
    fontFamily: vars.font.display,
    fontSize: vars.fontSize[1],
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
    padding: `${vars.space[2]} ${vars.space[3]}`,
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
    padding: vars.space[6],
});
