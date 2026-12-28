package android.print;

import org.junit.Test;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class PrintDocumentCallbacksTest {
    @Test
    public void webViewMayDeferPageCountUntilWrite() {
        assertTrue(PrintDocumentCallbacks.canWrite(PrintDocumentInfo.PAGE_COUNT_UNKNOWN));
        assertTrue(PrintDocumentCallbacks.canWrite(3));
        assertFalse(PrintDocumentCallbacks.canWrite(0));
        assertFalse(PrintDocumentCallbacks.canWrite(-2));
    }
}
