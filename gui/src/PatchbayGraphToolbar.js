import React, { useEffect, useId, useRef } from 'react';
import './PatchbayGraphToolbar.css';
import { useEngineSession } from './EngineClientProvider';

const closeDisclosure = (disclosure, restoreFocus = false) => {
    disclosure.open = false;
    if (restoreFocus) disclosure.querySelector('summary').focus();
};

const toolbarIcons = {
    search: 'M12 8a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0Zm-1.3 3.2L16 16.5',
    expand: 'm6 7 4-4 4 4M6 13l4 4 4-4M3 10h14',
    graph: 'M2.5 3.5h5v5h-5zM12.5 11.5h5v5h-5zM7.5 6H15v5.5',
    profiles: 'M2.5 3.5h15v13h-15zM4.5 13c.4-1.5 1.3-2.5 2.5-2.5s2.1 1 2.5 2.5M12 7h3m-3 3h3m-3 3h2M8.5 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Z',
    minus: 'M5 10h10',
    plus: 'M5 10h10M10 5v10',
    recenter: 'M3 7V3h4m6 0h4v4m0 6v4h-4m-6 0H3v-4m4-6h6v6H7z',
    arrange: 'M2.5 3.5h5v5h-5zM2.5 11.5h5v5h-5zM12.5 7.5h5v5h-5zM7.5 6h2.5v8H7.5m2.5-4h2.5',
};

export const ToolbarIcon = ({ icon }) => <svg className="patchbay-toolbar-icon" viewBox="0 0 20 20"
    aria-hidden="true" focusable="false"><path d={toolbarIcons[icon]} /></svg>;

export function PatchbayViewportControls({ onZoomOut, onZoomIn, onRecenter, onAutoArrange, hasNodes }) {
    return <div className="patchbay-viewport-actions" role="group" aria-label="Graph viewport">
        <div className="patchbay-viewport-zoom" role="group" aria-label="Graph zoom">
            <button type="button" className="patchbay-toolbar-control" aria-label="Zoom out" title="Zoom out"
                disabled={!hasNodes} onClick={onZoomOut}><ToolbarIcon icon="minus" /></button>
            <button type="button" className="patchbay-toolbar-control" aria-label="Zoom in" title="Zoom in"
                disabled={!hasNodes} onClick={onZoomIn}><ToolbarIcon icon="plus" /></button>
        </div>
        <button type="button" className="patchbay-toolbar-control" aria-label="Recenter graph" title="Recenter graph"
            disabled={!hasNodes} onClick={onRecenter}><ToolbarIcon icon="recenter" /></button>
        {onAutoArrange && <button type="button" className="patchbay-toolbar-control" aria-label="Auto-arrange"
            title="Auto-arrange blocks without changing connections or names" disabled={!hasNodes} onClick={onAutoArrange}>
            <ToolbarIcon icon="arrange" />Auto-arrange
        </button>}
    </div>;
}

export default function PatchbayGraphToolbar({
    filtersActive, onClearFilters, onExpandAll, onCollapseAll, onRevealConnection,
    hasSelection, onCancelSelection, onResetLayout, profileCount, onShowProfiles, children,
    onZoomOut, onZoomIn, onRecenter, onAutoArrange, hasNodes, viewTabs, graphVisible = true,
    configurationActions, configurationNotice,
}) {
    const engineSession = useEngineSession();
    const confirmedProfileCount = engineSession?.confirmedProfiles.length ?? profileCount;
    const toolbarRef = useRef(null);
    const disclosureGroup = useId();

    useEffect(() => {
        const toolbar = toolbarRef.current;
        const closeOnOutsideClick = event => {
            if (!toolbar.contains(event.target)) {
                toolbar.querySelectorAll('details[open]').forEach(disclosure => closeDisclosure(disclosure));
            }
        };
        document.addEventListener('pointerdown', closeOnOutsideClick);
        return () => document.removeEventListener('pointerdown', closeOnOutsideClick);
    }, []);

    const runViewAction = (event, action) => {
        const disclosure = event.currentTarget.closest('details');
        action();
        if (disclosure.open) closeDisclosure(disclosure, true);
    };

    return <div ref={toolbarRef} className="patchbay-toolbar patchbay-graph-toolbar" role="group" aria-label="Routing graph controls"
        onKeyDown={event => {
            const disclosure = event.target.closest('details[open]');
            if (event.key !== 'Escape' || !disclosure) return;
            event.preventDefault();
            event.stopPropagation();
            closeDisclosure(disclosure, true);
        }}>
        {viewTabs}
        {graphVisible && <><div className="patchbay-toolbar-actions">
            <details className="patchbay-toolbar-foldout patchbay-search-disclosure" name={disclosureGroup}>
                <summary className="patchbay-toolbar-control">
                    <ToolbarIcon icon="search" />
                    Search &amp; filters
                    {filtersActive && <span className="patchbay-search-active">Filters active</span>}
                </summary>
                <div className="patchbay-search">
                    {children}
                    {filtersActive && onClearFilters && <button type="button" className="patchbay-clear-filters"
                        onClick={event => {
                            onClearFilters();
                            event.currentTarget.closest('details').querySelector('input')?.focus();
                        }}>Clear filters</button>}
                </div>
            </details>
            <div className="patchbay-view-actions" role="group" aria-label="Graph view actions">
                <button type="button" className="patchbay-toolbar-control" title="Open all blocks and show all ports" onClick={onExpandAll}>
                    <ToolbarIcon icon="expand" />Expand all
                </button>
                <details className="patchbay-toolbar-foldout patchbay-tools" name={disclosureGroup}>
                    <summary className="patchbay-toolbar-control"><ToolbarIcon icon="graph" />Graph view</summary>
                    <div className="patchbay-tool-actions">
                        <div className="patchbay-action-group" role="group" aria-label="Blocks">
                            <span aria-hidden="true">Blocks</span>
                            <button type="button" onClick={event => runViewAction(event, onCollapseAll)}>Collapse all</button>
                            {onResetLayout && <button type="button" onClick={event => runViewAction(event, onResetLayout)}>Reset block layout and names</button>}
                        </div>
                        <div className="patchbay-action-group" role="group" aria-label="Connections">
                            <span aria-hidden="true">Connections</span>
                            {onRevealConnection && <button type="button"
                                onClick={event => runViewAction(event, onRevealConnection)}>Show a configured connection</button>}
                            <button type="button" disabled={!hasSelection}
                                onClick={event => runViewAction(event, onCancelSelection)}>Cancel selection</button>
                        </div>
                    </div>
                </details>
            </div>
            <button type="button" className="patchbay-toolbar-control patchbay-profile-button" onClick={onShowProfiles}
                aria-haspopup="dialog" title="Manage saved application profiles">
                <ToolbarIcon icon="profiles" />
                <span>Profiles</span><span className="patchbay-profile-count">{confirmedProfileCount}</span>
            </button>
        </div>
        <PatchbayViewportControls {...{ onZoomOut, onZoomIn, onRecenter, onAutoArrange, hasNodes }} /></>}
        {engineSession && <div className="patchbay-configuration-actions">
            <span data-state={!engineSession.apiState ? 'offline' : engineSession.configurationDirty || configurationNotice ? 'pending' : 'applied'}
                role="status" aria-label="Routing configuration">
                {configurationNotice || (engineSession.configurationDirty
                    ? engineSession.pendingChangeCount === 1 ? '1 change pending'
                        : engineSession.pendingChangeCount > 1 ? `${engineSession.pendingChangeCount} changes pending` : 'Changes pending'
                    : engineSession.apiState ? 'Configuration applied' : 'Engine disconnected')}
            </span>
            {configurationActions}
        </div>}
    </div>;
}
