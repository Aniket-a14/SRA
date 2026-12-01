export interface CanvasSize {
    width: number;
    height: number;
}

/**
 * Run a DPR-aware 2D canvas animation loop that caches bounds on resize and pauses automatically
 * when scrolled off-screen, when the browser tab is hidden, or when reduced motion is requested.
 */
export function startCanvasAnimation(
    canvas: HTMLCanvasElement,
    drawFrame: (ctx: CanvasRenderingContext2D, size: CanvasSize, time: number) => number,
): () => void {
    const ctx = canvas.getContext("2d");
    if (!ctx) return () => {};

    let width = 0;
    let height = 0;
    let time = 0;
    let frameId = 0;
    let isInViewport = true;
    let isDisposed = false;

    const prefersReducedMotion =
        typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const measure = () => {
        const dpr = window.devicePixelRatio || 1;
        const rect = canvas.getBoundingClientRect();
        width = rect.width;
        height = rect.height;
        canvas.width = Math.max(1, Math.floor(width * dpr));
        canvas.height = Math.max(1, Math.floor(height * dpr));
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const canTick = () => !isDisposed && isInViewport && document.visibilityState !== "hidden";

    const stopLoop = () => {
        if (frameId) {
            cancelAnimationFrame(frameId);
            frameId = 0;
        }
    };

    const tick = () => {
        frameId = 0;
        if (!canTick()) return;
        if (width > 0 && height > 0) {
            ctx.clearRect(0, 0, width, height);
            time = drawFrame(ctx, { width, height }, time);
        }
        if (!prefersReducedMotion && canTick()) {
            frameId = requestAnimationFrame(tick);
        }
    };

    const scheduleTick = () => {
        if (prefersReducedMotion) {
            if (!frameId && canTick() && width > 0 && height > 0) {
                ctx.clearRect(0, 0, width, height);
                drawFrame(ctx, { width, height }, time);
            }
            return;
        }
        if (!frameId && canTick()) {
            frameId = requestAnimationFrame(tick);
        }
    };

    measure();
    scheduleTick();

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(() => {
            measure();
            if (prefersReducedMotion) scheduleTick();
        });
        resizeObserver.observe(canvas);
    } else {
        window.addEventListener("resize", measure);
    }

    let intersectionObserver: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined") {
        intersectionObserver = new IntersectionObserver(
            ([entry]) => {
                isInViewport = Boolean(entry?.isIntersecting);
                if (isInViewport) {
                    scheduleTick();
                } else {
                    stopLoop();
                }
            },
            { threshold: 0 },
        );
        intersectionObserver.observe(canvas);
    }

    const onVisibilityChange = () => {
        if (document.visibilityState === "visible") {
            scheduleTick();
        } else {
            stopLoop();
        }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
        isDisposed = true;
        stopLoop();
        document.removeEventListener("visibilitychange", onVisibilityChange);
        if (resizeObserver) {
            resizeObserver.disconnect();
        } else {
            window.removeEventListener("resize", measure);
        }
        intersectionObserver?.disconnect();
    };
}
