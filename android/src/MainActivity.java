package np.org.nzinc.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;
import java.io.IOException;
import java.io.OutputStream;

/** Shows the NZINC web app full screen, and adds what a web view lacks: choosing photos, printing and saving the backup. */
public class MainActivity extends Activity {
    private static final String HOME = "https://nzincnepal-hash.github.io/nzinc-app/docs/";
    private static final int PICK = 1, SAVE = 2;
    private WebView web;
    private ValueCallback<Uri[]> picked;
    private String backup;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        FrameLayout frame = new FrameLayout(this);
        frame.addView(web);
        setContentView(frame);
        // From Android 15 apps are drawn behind the status bar, the navigation bar and the keyboard, so the page is kept clear of them.
        if (Build.VERSION.SDK_INT >= 35) frame.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
            @Override public WindowInsets onApplyWindowInsets(View view, WindowInsets insets) {
                Insets in = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(in.left, in.top, in.right, in.bottom);
                return WindowInsets.CONSUMED;
            }
        });
        // Android 16 no longer calls onBackPressed.
        if (Build.VERSION.SDK_INT >= 36) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, new OnBackInvokedCallback() {
            @Override public void onBackInvoked() { if (web.canGoBack()) web.goBack(); else moveTaskToBack(true); }
        });
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.addJavascriptInterface(new Bridge(), "NzincAndroid");
        web.setWebViewClient(new WebViewClient() {
            // Only the NZINC app itself opens in here, so no other site can reach the bridge.
            @Override public boolean shouldOverrideUrlLoading(WebView view, String url) {
                if (url.startsWith(HOME)) return false;
                open(new Intent(Intent.ACTION_VIEW, Uri.parse(url)), 0);
                return true;
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) view.loadDataWithBaseURL(null, "<meta name=viewport content='width=device-width'>"
                    + "<body style='font:18px sans-serif;padding:24px'><h1>No connection</h1><p>Check your internet, then try again.</p><a href='" + HOME + "'>Try again</a>",
                    "text/html", "utf-8", null);
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (picked != null) picked.onReceiveValue(null);
                picked = callback;
                Intent intent = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*")
                    .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                if (open(intent, PICK)) return true;
                picked = null;
                return false;
            }
        });
        web.loadUrl(HOME);
    }

    private boolean open(Intent intent, int request) {
        try {
            if (request == 0) startActivity(intent); else startActivityForResult(intent, request);
            return true;
        } catch (ActivityNotFoundException e) {
            say("No app on this phone can open that.");
            return false;
        }
    }

    private void say(String text) { Toast.makeText(this, text, Toast.LENGTH_LONG).show(); }

    class Bridge {
        @JavascriptInterface public void print() {
            runOnUiThread(new Runnable() { @Override public void run() {
                ((PrintManager) getSystemService(PRINT_SERVICE)).print("NZINC ID cards", web.createPrintDocumentAdapter("NZINC ID cards"),
                    new PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build());
            } });
        }
        @JavascriptInterface public void save(final String name, final String text) {
            runOnUiThread(new Runnable() { @Override public void run() {
                backup = text;
                open(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/json")
                    .putExtra(Intent.EXTRA_TITLE, name), SAVE);
            } });
        }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        boolean ok = result == RESULT_OK && data != null;
        if (request == PICK && picked != null) {
            Uri[] uris = null;
            ClipData many = ok ? data.getClipData() : null;
            if (many != null) {
                uris = new Uri[many.getItemCount()];
                for (int i = 0; i < uris.length; i++) uris[i] = many.getItemAt(i).getUri();
            } else if (ok && data.getData() != null) uris = new Uri[] { data.getData() };
            picked.onReceiveValue(uris);
            picked = null;
        } else if (request == SAVE && ok) {
            // backup is null if Android closed the app while the file was being chosen.
            try (OutputStream out = getContentResolver().openOutputStream(data.getData())) {
                if (backup == null) throw new IOException("backup lost");
                out.write(backup.getBytes("UTF-8"));
                say("Backup saved. It holds private details, so keep it safe. Photos are not included.");
            } catch (IOException e) {
                say("The backup was NOT saved. Please try again.");
            }
            backup = null;
        }
    }

    @Override public void onBackPressed() {
        if (web.canGoBack()) web.goBack(); else super.onBackPressed();
    }
}
