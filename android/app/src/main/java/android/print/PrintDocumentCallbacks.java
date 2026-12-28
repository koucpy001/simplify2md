package android.print;

/**
 * Bridges Android's WebView print adapter callbacks for direct PDF generation.
 *
 * The SDK stub exposes the abstract callback constructors as package-private
 * (AOSP marks them @hide), so a tiny same-package helper is the only public-API
 * compatible way to instantiate them for PrintDocumentAdapter.onLayout/onWrite.
 * Only the documented callback methods are overridden.
 */
public final class PrintDocumentCallbacks {

    public interface BooleanSink {
        void finish(boolean ok);
    }

    private PrintDocumentCallbacks() {}

    static boolean canWrite(int count) {
        // WebView may defer pagination until onWrite(ALL_PAGES).
        return count == PrintDocumentInfo.PAGE_COUNT_UNKNOWN || count > 0;
    }

    public static PrintDocumentAdapter.LayoutResultCallback layout(final BooleanSink sink) {
        return new PrintDocumentAdapter.LayoutResultCallback() {
            @Override
            public void onLayoutFinished(PrintDocumentInfo info, boolean changed) {
                sink.finish(info != null && canWrite(info.getPageCount()));
            }

            @Override
            public void onLayoutFailed(CharSequence error) {
                sink.finish(false);
            }

            @Override
            public void onLayoutCancelled() {
                sink.finish(false);
            }
        };
    }

    public static PrintDocumentAdapter.WriteResultCallback write(final BooleanSink sink) {
        return new PrintDocumentAdapter.WriteResultCallback() {
            @Override
            public void onWriteFinished(PageRange[] pages) {
                sink.finish(pages != null && pages.length > 0);
            }

            @Override
            public void onWriteFailed(CharSequence error) {
                sink.finish(false);
            }

            @Override
            public void onWriteCancelled() {
                sink.finish(false);
            }
        };
    }
}
