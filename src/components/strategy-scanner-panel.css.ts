// src/components/strategy-scanner-panel.css.ts

import { style, styleVariants } from '@vanilla-extract/css';
import { vars } from '../theme.css';

export const root = style({
    display: 'flex',
    flexDirection: 'column',
    height: '100%',
    padding: vars.space[4],
    overflowY: 'auto',
    fontFamily: vars.font.body,
    fontSize: vars.fontSize[3],
    color: vars.color.foreground,
});

export const heading = style({
    margin: `0 0 ${vars.space[5]} 0`,
    fontFamily: vars.font.display,
    fontSize: vars.fontSize[4],
    fontWeight: 700,
    color: vars.color.foreground,
});

export const sectionTitle = style({
    marginBottom: vars.space[4],
    fontFamily: vars.font.display,
    fontWeight: 700,
    fontSize: vars.fontSize[3],
    color: vars.color.foreground,
});

export const row = style({
    display: 'flex',
    gap: vars.space[4],
    flexWrap: 'wrap',
    alignItems: 'center',
});

export const rowMb = style([
    row,
    {
        marginBottom: vars.space[4],
    },
]);

export const inlineGroup = style({
    display: 'inline-flex',
    alignItems: 'center',
    gap: vars.space[2],
    fontSize: vars.fontSize[2],
    color: vars.color.foreground,
});

export const dashedCard = style({
    padding: vars.space[4],
    border: `1px dashed ${vars.color.borderBright}`,
    marginBottom: vars.space[4],
    borderRadius: vars.radius.sm,
    background: vars.color.panelRaised,
});

export const actionCard = style({
    padding: vars.space[4],
    border: `1px solid ${vars.color.border}`,
    marginBottom: vars.space[6],
    borderRadius: vars.radius.sm,
    background: vars.color.panelRaised,
});

export const stagedBox = style({
    marginTop: vars.space[4],
    padding: vars.space[4],
    background: vars.color.inset,
    border: `1px solid ${vars.color.border}`,
    borderRadius: vars.radius.sm,
    fontSize: vars.fontSize[2],
});

export const stagedList = style({
    margin: `${vars.space[2]} 0 0 0`,
    paddingLeft: vars.space[6],
    display: 'flex',
    flexDirection: 'column',
    gap: vars.space[1],
});

export const stagedItem = style({
    display: 'flex',
    alignItems: 'center',
    gap: vars.space[4],
});

export const removeBtn = style({
    color: vars.color.danger,
});

export const inputSm = style({
    width: '5.5rem',
});

export const inputXs = style({
    width: '4.25rem',
});

export const selectAuto = style({
    width: 'auto',
});

export const checkLabel = style({
    display: 'inline-flex',
    alignItems: 'center',
    gap: vars.space[2],
    fontSize: vars.fontSize[3],
    cursor: 'pointer',
});

export const listStack = style({
    display: 'flex',
    flexDirection: 'column',
    gap: vars.space[4],
});

export const targetCard = style({
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: vars.space[4],
    padding: vars.space[4],
    border: `1px solid ${vars.color.border}`,
    borderRadius: vars.radius.sm,
    background: vars.color.inset,
});

export const targetSummary = style({
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: vars.space[2],
    minWidth: 0,
    fontSize: vars.fontSize[2],
});

export const targetActions = style({
    display: 'flex',
    alignItems: 'center',
    gap: vars.space[2],
    flexShrink: 0,
});

export const iconColor = styleVariants({
    warning: { color: vars.color.warning },
    danger: { color: vars.color.danger },
    active: { color: vars.color.accent },
    muted: { color: vars.color.mutedForeground },
});

export const metaTag = styleVariants({
    trade: { marginLeft: vars.space[2], fontSize: vars.fontSize[2], color: vars.color.danger },
    alert: { marginLeft: vars.space[2], fontSize: vars.fontSize[2], color: vars.color.info },
    monitoring: { marginLeft: vars.space[2], fontSize: vars.fontSize[2], color: vars.color.foreground },
    error: { marginLeft: vars.space[2], fontSize: vars.fontSize[2], color: vars.color.danger },
    triggered: { marginLeft: vars.space[2], fontSize: vars.fontSize[2], color: vars.color.warning },
});

export const historyHeader = style({
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    margin: `${vars.space[6]} 0 ${vars.space[4]} 0`,
});

export const historyHeading = style({
    margin: 0,
    fontFamily: vars.font.display,
    fontSize: vars.fontSize[4],
    fontWeight: 700,
    color: vars.color.foreground,
});

export const historyList = style({
    display: 'flex',
    flexDirection: 'column',
    gap: vars.space[3],
});

export const historyCard = style({
    padding: `${vars.space[3]} ${vars.space[4]}`,
    border: `1px solid ${vars.color.border}`,
    borderRadius: vars.radius.sm,
    background: vars.color.inset,
    fontSize: vars.fontSize[2],
});

export const historyMeta = style({
    display: 'flex',
    justifyContent: 'space-between',
    gap: vars.space[4],
    marginBottom: vars.space[1],
});

export const historyTime = style({
    color: vars.color.mutedForeground,
});

export const historySummary = style({
    whiteSpace: 'pre-line',
    color: vars.color.foreground,
});

export const emptyText = style({
    color: vars.color.mutedForeground,
    fontSize: vars.fontSize[2],
});
