/** Element Plus keeps closed poppers in the DOM, so presence alone is not enough. */
export function hasVisibleCanvasOverlay(): boolean {
    return Array.from(document.querySelectorAll<HTMLElement>(
        '.el-select-dropdown, .el-dropdown-menu, .el-popover, .el-overlay-dialog, .el-message-box__wrapper, .el-image-viewer__wrapper',
    )).some(element => {
        if (!element.getClientRects().length || element.closest('[aria-hidden="true"]')) return false;
        const style = getComputedStyle(element);
        return style.display !== 'none' && style.visibility !== 'hidden';
    });
}
