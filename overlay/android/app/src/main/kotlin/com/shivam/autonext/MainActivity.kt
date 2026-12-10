package com.shivam.autonext

import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.ColorDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.Settings
import android.view.Gravity
import android.view.Menu
import android.view.MenuItem
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.PopupMenu
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import android.window.OnBackInvokedDispatcher
import androidx.core.content.FileProvider
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

/**
 * AutoNext: opens Sahakar Paathshaala in a WebView and injects autonext.js into every page and frame.
 * The script clicks the Next arrow after a video has fully ended, and waits while a question is on screen.
 */
class MainActivity : Activity() {

    companion object {
        const val HOME = "https://sahakarpaathshaala.nucfdc.in/login"
        const val REPO = "shivamkumar-ds/autonext"
        // Fixes to the script reach every phone on next launch, no reinstall needed.
        const val SCRIPT_URL = "https://raw.githubusercontent.com/$REPO/main/overlay/android/app/src/main/assets/autonext.js"
        const val DESKTOP_UA =
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
        const val FILE_PICK = 41
        const val MATCH = ViewGroup.LayoutParams.MATCH_PARENT
        const val SITE = "https://sahakarpaathshaala.nucfdc.in"
        const val KEEP_LOGIN_SECONDS = 60 * 60 * 24 * 60 // 60 days

        /** Copies the site's sessionStorage into localStorage, so a login kept there survives closing the app. */
        const val KEEP_SESSION_JS = """(function(){try{
if(location.hostname.indexOf('nucfdc.in')<0)return;
var K='__crowSession';
if(sessionStorage.length===0){var b=localStorage.getItem(K);if(b){var o=JSON.parse(b);for(var k in o)sessionStorage.setItem(k,o[k]);}}
var save=function(){try{var o={};for(var i=0;i<sessionStorage.length;i++){var k=sessionStorage.key(i);o[k]=sessionStorage.getItem(k);}localStorage.setItem(K,JSON.stringify(o));}catch(e){}};
setInterval(save,5000);addEventListener('pagehide',save);document.addEventListener('visibilitychange',save);
}catch(e){}})();"""
    }

    private lateinit var root: FrameLayout
    private lateinit var web: WebView
    private lateinit var bar: ProgressBar
    private lateinit var topBar: View
    private lateinit var home: View
    private lateinit var homeStatus: TextView
    private lateinit var homeSub: TextView
    private var customView: View? = null
    private var customCallback: WebChromeClient.CustomViewCallback? = null
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var script = ""
    private var docStartScripts = false
    private var mobileUa = ""
    private var lastBack = 0L
    private var pendingApk: File? = null
    private var updateBusy = false
    private var installerLaunched = false
    private var permDialog: AlertDialog? = null
    private var promptDialog: AlertDialog? = null
    private var lastUpdateCheck = 0L
    private val prefs by lazy { getSharedPreferences("autonext", Context.MODE_PRIVATE) }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        root = FrameLayout(this).apply { setBackgroundColor(Color.parseColor("#1E1E1E")) }
        web = WebView(this)
        bar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            visibility = View.GONE
        }
        home = buildHome()
        val content = FrameLayout(this).apply {
            addView(web, FrameLayout.LayoutParams(MATCH, MATCH))
            addView(bar, FrameLayout.LayoutParams(MATCH, dp(4), Gravity.TOP))
            addView(home, FrameLayout.LayoutParams(MATCH, MATCH))
        }
        topBar = buildTopBar()
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(topBar, LinearLayout.LayoutParams(MATCH, dp(52)))
            addView(content, LinearLayout.LayoutParams(MATCH, 0, 1f))
        }
        root.addView(column, FrameLayout.LayoutParams(MATCH, MATCH))
        setContentView(root)
        // Newer Android draws apps under the status/navigation bars: keep everything inside them.
        root.setOnApplyWindowInsetsListener { v, insets ->
            val top: Int
            val bottom: Int
            if (Build.VERSION.SDK_INT >= 30) {
                top = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout()).top
                bottom = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.ime()).bottom
            } else {
                top = insets.systemWindowInsetTop
                bottom = insets.systemWindowInsetBottom
            }
            v.setPadding(0, top, 0, bottom)
            insets
        }

        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            loadWithOverviewMode = true
            useWideViewPort = true
            builtInZoomControls = true
            displayZoomControls = false
            javaScriptCanOpenWindowsAutomatically = true
            setSupportMultipleWindows(false)
            allowFileAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
        }
        mobileUa = web.settings.userAgentString ?: ""
        if (prefs.getBoolean("desktop", false)) web.settings.userAgentString = DESKTOP_UA

        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true)

        restoreLogin()

        script = loadScript()
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            // Runs before the site's own code, so the saved login is back in place in time.
            WebViewCompat.addDocumentStartJavaScript(web, KEEP_SESSION_JS, setOf(SITE))
            // Main page + every iframe (YouTube/Vimeo players included).
            WebViewCompat.addDocumentStartJavaScript(web, script, setOf("*"))
            docStartScripts = true
        }

        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val scheme = request.url.scheme ?: return false
                if (scheme == "http" || scheme == "https") return false
                openExternal(request.url)
                return true
            }

            override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                bar.visibility = View.VISIBLE
            }

            override fun onPageFinished(view: WebView, url: String?) {
                bar.visibility = View.GONE
                if (!docStartScripts) view.evaluateJavascript(script, null) // old WebView: main page only
                saveLogin()
                if (url != null && url.contains("nucfdc.in") && !url.contains("login", ignoreCase = true)) {
                    prefs.edit().putString("lastUrl", url).apply()
                }
            }
        }

        web.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView, newProgress: Int) {
                bar.progress = newProgress
                bar.visibility = if (newProgress < 100) View.VISIBLE else View.GONE
            }

            override fun onShowCustomView(view: View, callback: CustomViewCallback) {
                if (customView != null) {
                    callback.onCustomViewHidden()
                    return
                }
                customView = view
                customCallback = callback
                root.addView(view, FrameLayout.LayoutParams(MATCH, MATCH))
                web.visibility = View.GONE
                topBar.visibility = View.GONE
                window.decorView.systemUiVisibility = (View.SYSTEM_UI_FLAG_FULLSCREEN
                        or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY)
            }

            override fun onHideCustomView() {
                exitFullscreen()
            }

            override fun onShowFileChooser(
                webView: WebView,
                filePathCallback: ValueCallback<Array<Uri>>,
                fileChooserParams: FileChooserParams
            ): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = filePathCallback
                return try {
                    startActivityForResult(fileChooserParams.createIntent(), FILE_PICK)
                    true
                } catch (e: Exception) {
                    fileCallback = null
                    false
                }
            }
        }

        web.setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            download(url, userAgent, contentDisposition, mimeType)
        }

        if (Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) {
                handleBack()
            }
        }

        showHome()

        refreshScript()
        checkUpdate(manual = false)
        if (!prefs.getBoolean("helpShown", false)) {
            prefs.edit().putBoolean("helpShown", true).apply()
            showHelp()
        }
    }

    // ---------- script ----------

    private fun loadScript(): String {
        val cached = prefs.getString("script", null)
        if (cached != null && prefs.getString("scriptApp", "") == myVersion() && cached.contains("__spAutoNext")) {
            return cached
        }
        return assets.open("autonext.js").bufferedReader().use { it.readText() }
    }

    /** Downloads the latest script for the next launch. */
    private fun refreshScript() = thread {
        try {
            val c = URL(SCRIPT_URL).openConnection() as HttpURLConnection
            c.connectTimeout = 8000
            c.readTimeout = 8000
            c.useCaches = false
            if (c.responseCode == 200) {
                val s = c.inputStream.bufferedReader().use { it.readText() }
                if (s.contains("__spAutoNext") && s.length < 300_000) {
                    prefs.edit().putString("script", s).putString("scriptApp", myVersion()).apply()
                }
            }
            c.disconnect()
        } catch (_: Exception) {
        }
    }

    // ---------- home screen ----------

    private fun label(s: String, size: Float, color: String, bold: Boolean = false): TextView =
        TextView(this).apply {
            text = s
            textSize = size
            setTextColor(Color.parseColor(color))
            gravity = Gravity.CENTER_HORIZONTAL
            if (bold) setTypeface(typeface, Typeface.BOLD)
        }

    private fun buildHome(): View {
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(24), dp(40), dp(24), dp(24))
            setBackgroundColor(Color.parseColor("#121212"))
            isClickable = true // don't let taps reach the page behind
        }
        col.addView(ImageView(this).apply { setImageResource(R.mipmap.ic_launcher) },
            LinearLayout.LayoutParams(dp(96), dp(96)))
        col.addView(label("AutoNext", 28f, "#FFFFFF", bold = true).apply { setPadding(0, dp(12), 0, dp(4)) })
        col.addView(label("Training videos play one after another, by themselves", 14f, "#B0B0B0"))

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(20), dp(20), dp(20))
            background = GradientDrawable().apply {
                cornerRadius = dp(18).toFloat()
                setColor(Color.parseColor("#FFB74D"))
            }
            isClickable = true
            isFocusable = true
            setOnClickListener { openSite() }
        }
        card.addView(label("📚  Mission Saksham", 21f, "#1A1A1A", bold = true).apply { gravity = Gravity.START })
        homeSub = label("", 14f, "#4A3410").apply {
            gravity = Gravity.START
            setPadding(0, dp(4), 0, 0)
        }
        card.addView(homeSub)
        col.addView(card, LinearLayout.LayoutParams(MATCH, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = dp(36)
        })

        homeStatus = label("", 13f, "#81C784").apply { setPadding(0, dp(14), 0, 0) }
        col.addView(homeStatus)
        col.addView(label("How it works", 14f, "#FFB74D").apply {
            setPadding(dp(12), dp(22), dp(12), dp(8))
            setOnClickListener { showHelp() }
        })
        col.addView(View(this), LinearLayout.LayoutParams(1, 0, 1f))
        col.addView(label("Made by Shivam Kumar\nSurat People's Co-operative Bank", 12f, "#8A8A8A"))
        // Scrolls on small screens / large font sizes; still fills the screen on big ones.
        return ScrollView(this).apply {
            isFillViewport = true
            setBackgroundColor(Color.parseColor("#121212"))
            addView(col, ViewGroup.LayoutParams(MATCH, ViewGroup.LayoutParams.WRAP_CONTENT))
        }
    }

    private fun showHome() {
        exitFullscreen()
        web.evaluateJavascript("document.querySelectorAll('video').forEach(function(v){v.pause()})", null)
        web.onPause()
        home.visibility = View.VISIBLE
        bar.visibility = View.GONE
        val loggedIn = prefs.getString("lastUrl", null) != null
        homeSub.text = if (loggedIn) "Tap to continue where you left off" else "Sahakar Paathshaala · tap to open"
        homeStatus.text = if (loggedIn) "✓ You're logged in on this phone" else "Log in once, AutoNext will remember it"
        homeStatus.setTextColor(Color.parseColor(if (loggedIn) "#81C784" else "#B0B0B0"))
    }

    private fun openSite() {
        home.visibility = View.GONE
        web.onResume()
        val cur = web.url
        if (cur.isNullOrBlank() || cur == "about:blank") {
            web.loadUrl(prefs.getString("lastUrl", null) ?: HOME)
        }
    }

    // ---------- navigation ----------

    private fun handleBack() {
        when {
            customView != null -> exitFullscreen()
            home.visibility != View.VISIBLE && web.canGoBack() -> web.goBack()
            home.visibility != View.VISIBLE -> showHome()
            System.currentTimeMillis() - lastBack < 2000 -> finish()
            else -> {
                lastBack = System.currentTimeMillis()
                toast("Press back again to exit")
            }
        }
    }

    @Deprecated("Used below Android 13")
    override fun onBackPressed() {
        handleBack()
    }

    private fun exitFullscreen() {
        val v = customView ?: return
        root.removeView(v)
        customView = null
        customCallback?.onCustomViewHidden()
        customCallback = null
        web.visibility = View.VISIBLE
        topBar.visibility = View.VISIBLE
        window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_VISIBLE
    }

    @Deprecated("File chooser result")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode == FILE_PICK) {
            fileCallback?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data))
            fileCallback = null
            return
        }
        super.onActivityResult(requestCode, resultCode, data)
    }

    // ---------- stay logged in ----------

    /** Saves the site's cookies (session cookies too) so the login survives closing the app. */
    private fun saveLogin() {
        val cm = CookieManager.getInstance()
        cm.flush()
        val c = cm.getCookie(SITE)
        if (c.isNullOrBlank()) prefs.edit().remove("cookies").apply()
        else prefs.edit().putString("cookies", c).apply()
    }

    /** Puts saved cookies back after the app was closed (only those the WebView lost). */
    private fun restoreLogin() {
        val saved = prefs.getString("cookies", null) ?: return
        val cm = CookieManager.getInstance()
        val have = (cm.getCookie(SITE) ?: "").split(";").map { it.trim().substringBefore("=") }.toSet()
        for (pair in saved.split(";")) {
            val p = pair.trim()
            val name = p.substringBefore("=")
            if (p.isEmpty() || name.isEmpty() || name in have) continue
            cm.setCookie(SITE, "$p; Max-Age=$KEEP_LOGIN_SECONDS; Path=/; Secure")
        }
        cm.flush()
    }

    private fun logOut() {
        AlertDialog.Builder(this)
            .setTitle("Log out?")
            .setMessage("AutoNext will forget your Sahakar Paathshaala login on this phone.")
            .setPositiveButton("Log out") { _, _ ->
                prefs.edit().remove("cookies").remove("lastUrl").apply()
                CookieManager.getInstance().removeAllCookies(null)
                CookieManager.getInstance().flush()
                WebStorage.getInstance().deleteAllData()
                web.clearCache(true)
                web.loadUrl("about:blank")
                web.clearHistory()
                showHome()
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    override fun onPause() {
        saveLogin()
        super.onPause()
    }

    // Keep the video running even if a notification pulls focus; only resume here.
    override fun onResume() {
        super.onResume()
        if (home.visibility != View.VISIBLE) web.onResume()
        web.resumeTimers()
        // Back from "Install unknown apps" settings / the installer → continue the update.
        val apk = pendingApk
        if (apk != null && apk.exists() && installerLaunched) {
            installerLaunched = false
            showInstallPrompt(apk)
        } else if (apk != null && apk.exists()) {
            installApk(apk)   // continues, or asks for the one-time permission again
        } else if (!updateBusy && System.currentTimeMillis() - lastUpdateCheck > 30 * 60 * 1000) {
            checkUpdate(manual = false)
        }
    }

    override fun onDestroy() {
        web.destroy()
        super.onDestroy()
    }

    // ---------- menu ----------

    private fun buildTopBar(): View {
        fun btn(t: String, size: Float, onTap: (View) -> Unit) = TextView(this).apply {
            text = t
            textSize = size
            setTextColor(Color.WHITE)
            setTypeface(typeface, Typeface.BOLD)
            gravity = Gravity.CENTER
            setPadding(dp(14), 0, dp(14), 0)
            setOnClickListener { onTap(it) }
        }
        return LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#1E1E1E"))
            setPadding(dp(8), 0, dp(0), 0)
            addView(TextView(this@MainActivity).apply {
                text = "AutoNext"
                textSize = 20f
                setTextColor(Color.WHITE)
                setTypeface(typeface, Typeface.BOLD)
                setPadding(dp(8), 0, 0, 0)
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            addView(btn("RELOAD", 13f) { if (home.visibility == View.VISIBLE) openSite() else web.reload() },
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, MATCH))
            addView(btn("⋮", 24f) { showMenu(it) },
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, MATCH))
        }
    }

    private fun showMenu(anchor: View) {
        val pm = PopupMenu(this, anchor)
        val m = pm.menu
        m.add(0, 2, 0, "Home")
        m.add(0, 8, 1, "Fit screen")
        m.add(0, 3, 2, "Desktop site").setCheckable(true).setChecked(prefs.getBoolean("desktop", false))
        m.add(0, 4, 3, "How to use")
        m.add(0, 5, 4, "Check for updates")
        m.add(0, 6, 5, "About")
        m.add(0, 7, 6, "Log out")
        pm.setOnMenuItemClickListener { onOptionsItemSelected(it) }
        pm.show()
    }

    override fun onOptionsItemSelected(item: MenuItem): Boolean {
        when (item.itemId) {
            1 -> if (home.visibility == View.VISIBLE) openSite() else web.reload()
            2 -> showHome()
            3 -> {
                val desktop = !prefs.getBoolean("desktop", false)
                prefs.edit().putBoolean("desktop", desktop).apply()
                item.isChecked = desktop
                web.settings.userAgentString = if (desktop) DESKTOP_UA else mobileUa
                web.reload()
            }
            4 -> showHelp()
            5 -> checkUpdate(manual = true)
            6 -> showAbout()
            7 -> logOut()
            8 -> fitScreen()
            else -> return super.onOptionsItemSelected(item)
        }
        return true
    }

    /** Resets zoom and forces the page to the phone's width, then scrolls to the top. */
    private fun fitScreen() {
        var n = 0
        while (n < 8 && web.zoomOut()) n++
        web.evaluateJavascript(
            "(function(){var m=document.querySelector('meta[name=viewport]');" +
            "if(!m){m=document.createElement('meta');m.name='viewport';document.head.appendChild(m);}" +
            "m.content='width=device-width, initial-scale=1';" +
            "window.scrollTo(0,0);document.documentElement.scrollTop=0;document.body&&(document.body.scrollTop=0);})()",
            null
        )
        toast("Fitted to screen")
    }

    private fun showHelp() {
        AlertDialog.Builder(this)
            .setTitle("How AutoNext works")
            .setMessage(
                "1. Tap Mission Saksham, log in once and open a module.\n\n" +
                "2. Play the video. When it ends, AutoNext taps the Next arrow by itself and the next video starts.\n\n" +
                "3. A question or test on screen? AutoNext waits. Answer it, then it carries on.\n\n" +
                "4. The label near the top of the screen shows \"AutoNext ON\" when it is working. Tap it to turn it off/on.\n\n" +
                "You stay logged in even after closing AutoNext (Menu → Log out to sign out).\n\n" +
                "Keep AutoNext open on screen while videos play. The screen stays on by itself and won't lock."
            )
            .setPositiveButton("Got it", null)
            .show()
    }

    private fun showAbout() {
        val pad = dp(20)
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(pad, pad, pad, 0)
        }
        box.addView(ImageView(this).apply {
            setImageResource(R.drawable.maker)
            scaleType = ImageView.ScaleType.CENTER_CROP
        }, LinearLayout.LayoutParams(dp(88), dp(88)))
        box.addView(TextView(this).apply {
            text = "AutoNext ${myVersion()}\nAuto Next for Sahakar Paathshaala\n\n" +
                "Made by Shivam Kumar\nSurat People's Co-operative Bank"
            gravity = Gravity.CENTER
            textSize = 15f
            setPadding(0, dp(12), 0, 0)
        })
        AlertDialog.Builder(this).setView(box).setPositiveButton("OK", null).show()
    }

    // ---------- updates ----------

    private fun myVersion(): String = try {
        packageManager.getPackageInfo(packageName, 0).versionName ?: "0"
    } catch (e: Exception) {
        "0"
    }

    private fun buildOf(v: String): Int =
        Regex("(\\d+)\\s*$").find(v)?.groupValues?.get(1)?.toIntOrNull() ?: 0

    private fun checkUpdate(manual: Boolean) = thread {
        lastUpdateCheck = System.currentTimeMillis()
        try {
            val c = URL("https://api.github.com/repos/$REPO/releases/latest").openConnection() as HttpURLConnection
            c.connectTimeout = 8000
            c.readTimeout = 8000
            c.setRequestProperty("Accept", "application/vnd.github+json")
            c.setRequestProperty("User-Agent", "AutoNext")
            if (c.responseCode != 200) throw Exception("GitHub said ${c.responseCode}")
            val j = JSONObject(c.inputStream.bufferedReader().use { it.readText() })
            c.disconnect()
            val tag = j.optString("tag_name").removePrefix("v")
            var found = ""
            val list = j.optJSONArray("assets")
            if (list != null) {
                for (i in 0 until list.length()) {
                    val a = list.getJSONObject(i)
                    if (a.optString("name").endsWith(".apk")) {
                        found = a.optString("browser_download_url")
                        break
                    }
                }
            }
            val apkUrl = found
            val notes = j.optString("body")
            val newer = buildOf(tag) > buildOf(myVersion())
            runOnUiThread {
                if (isFinishing) return@runOnUiThread
                if (newer && apkUrl.isNotEmpty()) {
                    if (updateBusy) return@runOnUiThread
                    updateBusy = true
                    // Mandatory: no "Later" button, the app can't be used until it is updated.
                    AlertDialog.Builder(this)
                        .setTitle("Update required")
                        .setMessage("A new version of AutoNext ($tag) is available. Please update to continue.\n\n$notes")
                        .setCancelable(false)
                        .setPositiveButton("Update now") { _, _ -> startUpdate(apkUrl, tag) }
                        .setNegativeButton("Exit") { _, _ -> finish() }
                        .show()
                } else if (manual) {
                    toast("You have the latest version (${myVersion()})")
                }
            }
        } catch (e: Exception) {
            if (manual) runOnUiThread { toast("Couldn't check for updates: ${e.message}") }
        }
    }

    /** Downloads the new APK inside the app (with progress), then opens Android's installer. */
    private fun startUpdate(url: String, tag: String) {
        val msg = TextView(this).apply {
            text = "Downloading AutoNext $tag…"
            setPadding(0, 0, 0, dp(12))
        }
        val progress = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            isIndeterminate = true
        }
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24), dp(20), dp(24), dp(8))
            addView(msg)
            addView(progress)
        }
        val dlg = AlertDialog.Builder(this).setTitle("Updating AutoNext").setView(box).setCancelable(false).show()

        thread {
            try {
                val dir = File(cacheDir, "updates").apply {
                    deleteRecursively()
                    mkdirs()
                }
                val out = File(dir, "AutoNext-update.apk")
                val conn = URL(url).openConnection() as HttpURLConnection
                conn.instanceFollowRedirects = true
                conn.connectTimeout = 15_000
                conn.readTimeout = 30_000
                conn.setRequestProperty("Accept", "application/octet-stream")
                try {
                    if (conn.responseCode !in 200..299) throw Exception("Server said ${conn.responseCode}")
                    val total = conn.contentLengthLong
                    var done = 0L
                    var lastPct = -1
                    conn.inputStream.use { input ->
                        out.outputStream().use { output ->
                            val buf = ByteArray(64 * 1024)
                            while (true) {
                                val n = input.read(buf)
                                if (n < 0) break
                                output.write(buf, 0, n)
                                done += n
                                val pct = if (total > 0) (done * 100 / total).toInt() else -1
                                if (pct != lastPct && pct >= 0) {
                                    lastPct = pct
                                    runOnUiThread {
                                        progress.isIndeterminate = false
                                        progress.progress = pct
                                        msg.text = "Downloading AutoNext $tag… $pct%"
                                    }
                                }
                            }
                        }
                    }
                } finally {
                    conn.disconnect()
                }
                runOnUiThread {
                    dlg.dismiss()
                    pendingApk = out
                    installApk(out)
                }
            } catch (e: Exception) {
                runOnUiThread {
                    dlg.dismiss()
                    AlertDialog.Builder(this)
                        .setTitle("Update failed")
                        .setMessage("${e.message}\n\nCheck your internet and try again.")
                        .setCancelable(false)
                        .setPositiveButton("Retry") { _, _ -> startUpdate(url, tag) }
                        .setNegativeButton("Exit") { _, _ -> finish() }
                        .show()
                }
            }
        }
    }

    /** Opens Android's installer. The first time, Android asks to allow installs from AutoNext. */
    private fun installApk(f: File) {
        permDialog?.dismiss()
        promptDialog?.dismiss()
        if (Build.VERSION.SDK_INT >= 26 && !packageManager.canRequestPackageInstalls()) {
            permDialog = AlertDialog.Builder(this)
                .setTitle("One-time permission")
                .setMessage("Turn on \"Allow from this source\" for AutoNext, then come back. The update will continue by itself.")
                .setPositiveButton("Open settings") { _, _ ->
                    try {
                        startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName")))
                    } catch (e: Exception) {
                        toast("Open Settings → Apps → AutoNext → Install unknown apps")
                    }
                }
                .setCancelable(false)
                .setNegativeButton("Exit") { _, _ -> finish() }
                .show()
            return
        }
        pendingApk = f   // if the person backs out of the installer, ask again on return
        installerLaunched = true
        try {
            val uri = FileProvider.getUriForFile(this, "$packageName.updates", f)
            startActivity(
                Intent(Intent.ACTION_VIEW)
                    .setDataAndType(uri, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            )
        } catch (e: Exception) {
            toast("Couldn't open the installer: ${e.message}")
        }
    }

    /** Shown when the person comes back from the installer without installing. */
    private fun showInstallPrompt(f: File) {
        promptDialog?.dismiss()
        promptDialog = AlertDialog.Builder(this)
            .setTitle("Finish updating")
            .setMessage("The update is downloaded. Tap Install to finish updating AutoNext.")
            .setCancelable(false)
            .setPositiveButton("Install") { _, _ -> installApk(f) }
            .setNegativeButton("Exit") { _, _ -> finish() }
            .show()
    }

    // ---------- helpers ----------

    private fun download(url: String, ua: String?, disposition: String?, mime: String?) {
        if (url.startsWith("blob:") || url.startsWith("data:")) {
            toast("This file can't be saved from the app")
            return
        }
        try {
            val name = URLUtil.guessFileName(url, disposition, mime)
            val req = DownloadManager.Request(Uri.parse(url))
                .setTitle(name)
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
            if (mime != null) req.setMimeType(mime)
            CookieManager.getInstance().getCookie(url)?.let { req.addRequestHeader("Cookie", it) }
            if (ua != null) req.addRequestHeader("User-Agent", ua)
            (getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager).enqueue(req)
            toast("Downloading $name to Downloads…")
        } catch (e: Exception) {
            openExternal(Uri.parse(url))
        }
    }

    private fun openExternal(uri: Uri) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri))
        } catch (e: Exception) {
            toast("No app can open this link")
        }
    }

    private fun toast(msg: String) = Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()
}
