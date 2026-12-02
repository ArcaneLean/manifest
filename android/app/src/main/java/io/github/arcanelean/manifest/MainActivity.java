package io.github.arcanelean.manifest;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.net.Uri;
import android.graphics.Insets;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/**
 * A single full-screen WebView locked to the Manifest site on GitHub Pages.
 *
 * - It always loads the live site, so a deploy to main updates the app; the
 *   PWA's own service worker handles offline use and the "update available"
 *   prompt exactly as in a browser.
 * - Navigation is restricted to START_URL and below (main + PR previews).
 *   Anything else is never opened: http(s) links are copied to the
 *   clipboard instead, so this can't double as a browser.
 * - window.ManifestNative.saveFile(...) lets the page save exports through
 *   Android's "save to…" picker (see src/lib/saveFile.js), since a WebView
 *   can't do blob: downloads on its own. File inputs get a picker too.
 */
public class MainActivity extends Activity {

    private static final int REQUEST_SAVE = 1;
    private static final int REQUEST_PICK = 2;

    private WebView webView;

    // In-flight save: the page's request id and the text to write.
    private int pendingSaveId;
    private String pendingSaveText;

    private ValueCallback<Uri[]> pendingFileCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        webView = new WebView(this);
        webView.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        webView.setBackgroundColor(getColor(R.color.bg));
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(getColor(R.color.bg));
        root.addView(webView);
        setContentView(root);
        keepClearOfSystemBars(root);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportMultipleWindows(false); // target=_blank navigates in place → goes through the filter below
        s.setMediaPlaybackRequiresUserGesture(true);
        CookieManager.getInstance().setAcceptCookie(true);

        webView.addJavascriptInterface(new NativeBridge(), "ManifestNative");
        webView.setWebViewClient(new LockedClient());
        webView.setWebChromeClient(new Chrome());

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            webView.loadUrl(BuildConfig.START_URL);
        }
    }

    /**
     * Apps targeting Android 15 are drawn edge to edge whether they like it or
     * not, so the status bar and the navigation bar would sit on top of the
     * page (hiding its header and back button). From Android 11 on we opt in
     * explicitly on every version and pad the WebView by the bars, the display
     * cutout and the keyboard, so behaviour is the same everywhere. The padding
     * shows the root's background, which matches the page. The keyboard is
     * included because adjustResize no longer resizes an edge-to-edge window.
     * Older versions keep the default (window fits inside the bars).
     */
    private void keepClearOfSystemBars(View root) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return;
        getWindow().setDecorFitsSystemWindows(false);
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            Insets i = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout()
                    | WindowInsets.Type.ime());
            v.setPadding(i.left, i.top, i.right, i.bottom);
            return WindowInsets.CONSUMED;
        });
    }

    static boolean isAllowed(Uri uri) {
        Uri base = Uri.parse(BuildConfig.START_URL);
        if (!"https".equals(uri.getScheme())) return false;
        if (!base.getHost().equalsIgnoreCase(uri.getHost())) return false;
        if (uri.getPort() != -1 && uri.getPort() != 443) return false;
        String path = uri.getPath() == null ? "/" : uri.getPath();
        String basePath = base.getPath();
        // "/manifest" (no trailing slash) is the same site as "/manifest/".
        return path.startsWith(basePath) || (path + "/").equals(basePath);
    }

    private class LockedClient extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (isAllowed(uri)) return false;

            String scheme = uri.getScheme() == null ? "" : uri.getScheme();
            if (scheme.equals("http") || scheme.equals("https")) {
                copyToClipboard("link", uri.toString());
                toast("not opening other sites · link copied");
            } else if (scheme.equals("mailto") || scheme.equals("tel") || scheme.equals("sms")) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (ActivityNotFoundException e) {
                    toast("no app for " + scheme + ": links");
                }
            }
            // Everything else (intent:, javascript:, other schemes) is dropped.
            return true;
        }
    }

    private class Chrome extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (pendingFileCallback != null) pendingFileCallback.onReceiveValue(null);
            pendingFileCallback = callback;
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            // The page only ever asks for JSON, but Android's file providers
            // label .json files inconsistently, so don't filter on type.
            intent.setType("*/*");
            try {
                startActivityForResult(intent, REQUEST_PICK);
            } catch (ActivityNotFoundException e) {
                pendingFileCallback = null;
                toast("no file picker available");
                return false;
            }
            return true;
        }
    }

    /** Exposed to the page as window.ManifestNative. */
    class NativeBridge {
        @JavascriptInterface
        public void saveFile(final int id, final String filename, final String mimeType, final String text) {
            runOnUiThread(() -> {
                String current = webView.getUrl();
                if (current == null || !isAllowed(Uri.parse(current))) {
                    reportSave(id, false, "not allowed from this page");
                    return;
                }
                if (pendingSaveText != null) reportSave(pendingSaveId, false, "superseded by another save");
                pendingSaveId = id;
                pendingSaveText = text;
                Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType(mimeType == null || mimeType.isEmpty() ? "application/octet-stream" : mimeType);
                intent.putExtra(Intent.EXTRA_TITLE, filename);
                try {
                    startActivityForResult(intent, REQUEST_SAVE);
                } catch (ActivityNotFoundException e) {
                    pendingSaveText = null;
                    reportSave(id, false, "no save dialog available on this device");
                }
            });
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        Uri uri = (resultCode == RESULT_OK && data != null) ? data.getData() : null;

        if (requestCode == REQUEST_PICK) {
            if (pendingFileCallback != null) {
                pendingFileCallback.onReceiveValue(uri == null ? null : new Uri[]{uri});
                pendingFileCallback = null;
            }
            return;
        }

        if (requestCode == REQUEST_SAVE) {
            int id = pendingSaveId;
            String text = pendingSaveText;
            pendingSaveText = null;
            if (text == null) return;
            if (uri == null) {
                reportSave(id, false, ""); // cancelled
                return;
            }
            try (OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                if (out == null) throw new java.io.IOException("couldn't open the file");
                out.write(text.getBytes(StandardCharsets.UTF_8));
                reportSave(id, true, "");
            } catch (Exception e) {
                reportSave(id, false, e.getMessage() == null ? "write failed" : e.getMessage());
            }
        }
    }

    private void reportSave(int id, boolean ok, String message) {
        String js = "window.__manifestNativeSaveResult && window.__manifestNativeSaveResult("
                + id + "," + ok + "," + JSONObject.quote(message) + ")";
        webView.evaluateJavascript(js, null);
    }

    private void copyToClipboard(String label, String text) {
        ClipboardManager cm = getSystemService(ClipboardManager.class);
        if (cm != null) cm.setPrimaryClip(ClipData.newPlainText(label, text));
    }

    private void toast(String msg) {
        Toast.makeText(this, msg, Toast.LENGTH_SHORT).show();
    }

    @Override
    public void onBackPressed() {
        if (webView.canGoBack()) webView.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        webView.saveState(outState);
    }

    @Override
    protected void onResume() {
        super.onResume();
        webView.onResume();
    }

    @Override
    protected void onPause() {
        webView.onPause();
        CookieManager.getInstance().flush();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        webView.destroy();
        super.onDestroy();
    }
}
