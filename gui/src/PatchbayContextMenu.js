import React from 'react';
import { createPortal } from 'react-dom';
import { BLOCK_PALETTES, OUTGOING_LINK_STYLES, blockPalette } from './routing-appearance';
import { readThemeNumber } from './theme/read-theme-token';
import './PatchbayContextMenu.css';

const LinkStyleSample = ({ preset }) => <svg className="routing-style-sample" viewBox="0 0 32 16" aria-hidden="true">
    <path d={preset.id === 'circuit' ? 'M2 12H8Q10 12 10 10V6Q10 4 12 4H29' :
        preset.id === 'step' ? 'M2 12H12Q16 12 16 8Q16 4 20 4H29' :
        preset.id === 'straight' ? 'M2 12L29 4' : preset.id === 'arc' ? 'M2 12Q14 -4 29 4' : 'M2 12C13 12 18 4 29 4'} />
    {preset.arrow && <path d="M24 1L29 4L24 7" />}
    {preset.id === 'flow' && <path d="M11 7L16 9L12 13" />}
    {preset.id === 'level' && <><circle cx="11" cy="10.8" r="1.4" fill="currentColor" /><circle cx="22" cy="5.1" r="2.3" fill="currentColor" /></>}
    {preset.id === 'level-segments' && <path d="M6 11.6Q9 11.4 12 10.1M19 6.7Q23 4.7 27 4.1" strokeWidth="var(--cable-sample-width)" />}
    {preset.id === 'level-meter' && <><circle cx="16" cy="8" r="6" fill="var(--paint-paper)" /><path d="M16 11V6" strokeWidth="var(--cable-sample-width)" /></>}
</svg>;

const BlockAppearanceMenu = ({ node, appearance, onChoose, onBack }) => <>
    <button type="button" role="menuitem" onClick={onBack}>‹ Back</button>
    <strong>{node.label}</strong>
    <div className="routing-appearance-options" role="group" aria-label="Block palette">
        <span>Block palette</span>
        {BLOCK_PALETTES.map(preset => <button key={preset.id} type="button" role="menuitemradio"
            aria-checked={(appearance?.palette || 'default') === preset.id} onClick={() => onChoose('palette', preset.id)}>
            <i aria-hidden="true" className="routing-palette-sample" style={{ background: preset.header, borderLeftColor: preset.cable }} />{preset.label}
        </button>)}
    </div>
    {node.outputs.some(group => group.endpoints.length > 0) && <div className="routing-appearance-options" role="group" aria-label="Outgoing links">
        <span>Outgoing links</span>
        {OUTGOING_LINK_STYLES.map(preset => <button key={preset.id} type="button" role="menuitemradio" title={preset.description}
            aria-checked={(appearance?.outgoing || 'default') === preset.id} onClick={() => onChoose('outgoing', preset.id)}>
            <span style={{ color: blockPalette(appearance?.palette).cable }}><LinkStyleSample preset={preset} /></span>{preset.label}
        </button>)}
    </div>}
</>;
export default function PatchbayContextMenu({ contextMenu, contextNode, appearance, contextMenuRef,
    showAppearance, chooseAppearance, onAction, sections }) {
    const contextMenuInset = readThemeNumber('--space-2');
    const contextMenuTop = contextMenu ? Math.max(contextMenuInset, Math.min(contextMenu.y,
        window.innerHeight - readThemeNumber(contextMenu.appearance ? '--appearance-menu-height' : '--routing-menu-height'))) : contextMenuInset;
    const contextMenuLeft = `clamp(var(--space-2), ${contextMenu.x}px, calc(var(--length-100-vw) - var(--length-360) - var(--space-2)))`;
    const navigateContextMenu = event => {
        const { key } = event;
        const shortcut = key === 'Enter' || event.altKey || event.ctrlKey || event.metaKey ? null
            : sections.flatMap(section => section.items).find(item => item && !item.disabled && item.key === key.toLowerCase());
        if (shortcut) {
            event.preventDefault();
            onAction(shortcut.action, true);
        } else if (key === 'ArrowRight' && event.target.getAttribute('aria-haspopup') === 'menu') {
            event.preventDefault();
            showAppearance(true);
        } else if (key === 'ArrowLeft' && contextMenu.appearance) {
            event.preventDefault();
            showAppearance(false);
        } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) {
            event.preventDefault();
            const items = [...event.currentTarget.querySelectorAll('button:not(:disabled)')];
            const index = items.indexOf(document.activeElement);
            const next = key === 'Home' ? 0 : key === 'End' ? items.length - 1 :
                (index + (key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
            items[next]?.focus();
        }
    };
    return createPortal(<div className="patchbay-context-menu" role="menu" ref={contextMenuRef}
            aria-label={contextMenu.appearance ? 'Block appearance' : contextMenu.kind === 'pane' ? 'Graph actions' :
                contextMenu.kind === 'node' ? contextNode?.type === 'process' ? 'Process actions' : 'Block actions' : 'Connection actions'}
            style={{ left: contextMenuLeft, top: contextMenuTop, maxHeight: `calc(var(--length-100-vh) - ${contextMenuTop}px - var(--space-2))` }}
            onKeyDown={navigateContextMenu}
            onPointerDown={event => event.stopPropagation()}>

            {contextMenu.appearance && contextNode ? <BlockAppearanceMenu node={contextNode} appearance={appearance}
                onChoose={chooseAppearance} onBack={() => showAppearance(false)} /> : sections.map(({ heading, description, items, separator }, index) =>
                    <React.Fragment key={index}>
                        {heading && <strong>{heading}</strong>}
                        {description && <p>{description}</p>}
                        {separator && <hr />}
                        {items.filter(Boolean).map(({ label, action, disabled, opensAppearance, shortcut, key: keyBinding, critical }) => <button key={label} type="button" role="menuitem"
                            className={opensAppearance ? 'routing-appearance-entry' : critical ? 'patchbay-context-danger' : undefined}
                            aria-keyshortcuts={keyBinding}
                            aria-haspopup={opensAppearance ? 'menu' : undefined} disabled={disabled}
                            onClick={opensAppearance ? () => showAppearance(true) : () => onAction(action)}>{label}
                            {shortcut && <kbd aria-hidden="true">{shortcut}</kbd>}
                        </button>)}
                    </React.Fragment>)}
        </div>, document.body);
}
