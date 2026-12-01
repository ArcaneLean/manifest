# Methods called from JavaScript via addJavascriptInterface.
-keepclassmembers class io.github.arcanelean.manifest.MainActivity$NativeBridge {
    @android.webkit.JavascriptInterface <methods>;
}
