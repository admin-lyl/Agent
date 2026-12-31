import {computed, onBeforeUnmount, onMounted, ref, type Ref} from 'vue';
import {readAssistantUi, updateAssistantUi} from './assistantUi';

type PanelSize = { width: number; height: number };
type ResizeAxis = 'width' | 'height' | 'both';

// Keep the user's size when the panel is closed and reopened in this session.
export function useAgentPanelResize(panel: Ref<HTMLElement | undefined>, projectId: string) {
    const preferredSize = ref<PanelSize>();
    const limits = ref({width: 420, height: 600});
    const resizing = ref<ResizeAxis>();
    let observer: ResizeObserver | undefined;
    let drag: {
        id: number;
        x: number;
        y: number;
        size: PanelSize;
        previous?: PanelSize;
        handle: HTMLElement
    } | undefined;

    function measure() {
        const element = panel.value, container = element?.parentElement;
        if (!element || !container) return;
        const styles = getComputedStyle(element);
        const right = parseFloat(styles.right) || 14;
        const bottom = parseFloat(styles.bottom) || 14;
        limits.value = {
            width: Math.max(1, container.clientWidth - right - 14),
            height: Math.max(1, container.clientHeight - bottom - 64)
        };
        container.style.setProperty('--assistant-width', `${element.getBoundingClientRect().width + 28}px`);
    }

    function constrain(size: PanelSize): PanelSize {
        return {
            width: Math.min(640, limits.value.width, Math.max(Math.min(360, limits.value.width), size.width)),
            height: Math.min(limits.value.height, Math.max(Math.min(420, limits.value.height), size.height)),
        };
    }

    const panelStyle = computed(() => {
        if (!preferredSize.value) return undefined;
        const size = constrain(preferredSize.value);
        return {width: `${size.width}px`, height: `${size.height}px`, top: 'auto'};
    });

    function startResize(event: PointerEvent, axis: ResizeAxis) {
        if (event.button !== 0 || !event.isPrimary || drag || !panel.value) return;
        event.preventDefault();
        measure();
        const bounds = panel.value.getBoundingClientRect();
        const handle = event.currentTarget as HTMLElement;
        drag = {
            id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            size: {width: bounds.width, height: bounds.height},
            previous: preferredSize.value,
            handle
        };
        resizing.value = axis;
        handle.focus({preventScroll: true});
        handle.setPointerCapture(event.pointerId);
    }

    function moveResize(event: PointerEvent) {
        if (!drag || event.pointerId !== drag.id) return;
        event.preventDefault();
        preferredSize.value = constrain({
            width: drag.size.width + (resizing.value !== 'height' ? drag.x - event.clientX : 0),
            height: drag.size.height + (resizing.value !== 'width' ? drag.y - event.clientY : 0),
        });
    }

    function finishResize(event?: PointerEvent) {
        if (!drag || event && event.pointerId !== drag.id) return;
        const previous = drag;
        drag = undefined;
        resizing.value = undefined;
        if (previous.handle.hasPointerCapture(previous.id)) previous.handle.releasePointerCapture(previous.id);
        if (preferredSize.value) void updateAssistantUi(projectId, preferredSize.value).catch(() => undefined);
    }

    function resetSize() {
        finishResize();
        preferredSize.value = undefined;
        void updateAssistantUi(projectId, {width: undefined, height: undefined}).catch(() => undefined);
    }

    function resizeWithKeys(event: KeyboardEvent, axis: ResizeAxis) {
        if (event.key === 'Escape' && drag) {
            event.preventDefault();
            preferredSize.value = drag.previous;
            finishResize();
            return;
        }
        if (event.key === 'Home') {
            event.preventDefault();
            resetSize();
            return;
        }
        if (event.altKey || event.ctrlKey || event.metaKey || drag || !panel.value) return;
        const horizontal = axis !== 'height' && ['ArrowLeft', 'ArrowRight'].includes(event.key);
        const vertical = axis !== 'width' && ['ArrowUp', 'ArrowDown'].includes(event.key);
        if (!horizontal && !vertical) return;
        event.preventDefault();
        measure();
        const bounds = panel.value.getBoundingClientRect(), step = event.shiftKey ? 40 : 16;
        preferredSize.value = constrain({
            width: bounds.width + (horizontal ? event.key === 'ArrowLeft' ? step : -step : 0),
            height: bounds.height + (vertical ? event.key === 'ArrowUp' ? step : -step : 0)
        });
        void updateAssistantUi(projectId, preferredSize.value).catch(() => undefined);
    }

    onMounted(() => {
        measure();
        void readAssistantUi(projectId).then(saved => {
            if (saved.width && panel.value) preferredSize.value = {
                width: saved.width,
                height: saved.height || panel.value.getBoundingClientRect().height
            };
        }).catch(() => undefined);
        if (panel.value?.parentElement) {
            observer = new ResizeObserver(measure);
            observer.observe(panel.value.parentElement);
            observer.observe(panel.value);
        }
    });
    onBeforeUnmount(() => {
        finishResize();
        observer?.disconnect();
    });
    return {panelStyle, resizing, startResize, moveResize, finishResize, resetSize, resizeWithKeys};
}
