const TOUCH_INTENT_PX = 10;
const EDGE_GUARD_PX = 24;
export const TOUCH_COMMIT_PX = 50;
const AXIS_RATIO = 1.25;

export function verticalIntent(x, y) {
    return Math.abs(y) >= Math.abs(x) * AXIS_RATIO;
}

export function cancelOnMultiTouch(cancel, signal) {
    document.addEventListener('touchstart', event => {
        if (event.touches.length > 1) cancel();
    }, { capture: true, passive: true, signal });
}

function horizontalScrollOwns(target, boundary) {
    for (let element = target; element; element = element.parentElement) {
        if (element.scrollWidth > element.clientWidth + 1 && /^(auto|scroll)$/.test(getComputedStyle(element).overflowX)) return true;
        if (element === boundary) break;
    }
    return false;
}

export function touchDistance(gesture, point, canPage, target, boundary) {
    const x = point.clientX - gesture.x;
    const y = point.clientY - gesture.y;
    if (!gesture.axis && Math.max(Math.abs(x), Math.abs(y)) >= TOUCH_INTENT_PX) {
        if (verticalIntent(x, y)) gesture.axis = 'y';
        else if (verticalIntent(y, x) && gesture.x > EDGE_GUARD_PX
            && gesture.x < document.documentElement.clientWidth - EDGE_GUARD_PX
            && !horizontalScrollOwns(target, boundary)) gesture.axis = 'x';
        else gesture.axis = 'native';

        if (gesture.axis !== 'native') {
            gesture.direction = (gesture.axis === 'x' ? x : y) < 0 ? 1 : -1;
            if (!canPage(gesture.axis, gesture.direction)) gesture.axis = 'native';
        }
    }

    const horizontal = gesture.axis === 'x';
    if (!(horizontal || gesture.axis === 'y')) return 0;
    const primary = horizontal ? x : y;
    const secondary = horizontal ? y : x;
    return verticalIntent(secondary, primary) ? Math.max(0, -primary * gesture.direction) : 0;
}
