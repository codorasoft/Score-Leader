package com.scoreleader.r0probe;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.speech.RecognitionService;
import android.speech.RecognitionSupport;
import android.speech.RecognitionSupportCallback;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.util.Log;
import android.widget.ScrollView;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.List;

/**
 * R0: which speech recognisers this phone has, which is the default, and which languages each reports.
 *
 * It only asks. It never calls startListening, never calls triggerModelDownload, holds no RECORD_AUDIO
 * and no INTERNET permission, so it can neither hear, transcribe, upload nor download anything.
 * Every line goes to the screen and to logcat with the tag R0PROBE.
 */
public class ProbeActivity extends Activity {
  private static final String TAG = "R0PROBE";
  private static final String[] LANGUAGES = {null, "ar-JO", "ar-PS", "ar-SA"};
  private static final String SAMSUNG = "com.samsung.android.intellivoiceservice";

  private final Handler main = new Handler(Looper.getMainLooper());
  private final StringBuilder text = new StringBuilder();
  private final List<SpeechRecognizer> recognizers = new ArrayList<>();
  private TextView view;
  private int pending;

  @Override
  protected void onCreate(Bundle saved) {
    super.onCreate(saved);
    view = new TextView(this);
    view.setTextIsSelectable(true);
    view.setPadding(24, 24, 24, 24);
    ScrollView scroll = new ScrollView(this);
    scroll.addView(view);
    setContentView(scroll);
    main.post(this::probe);
  }

  @Override
  protected void onDestroy() {
    for (SpeechRecognizer recognizer : recognizers) recognizer.destroy();
    recognizers.clear();
    super.onDestroy();
  }

  private void line(String s) {
    for (int i = 0; i < s.length(); i += 3000) Log.i(TAG, s.substring(i, Math.min(s.length(), i + 3000)));
    text.append(s).append('\n');
    view.setText(text);
  }

  private void probe() {
    line("BEGIN model=" + Build.MODEL + " android=" + Build.VERSION.RELEASE + " sdk=" + Build.VERSION.SDK_INT + " build=" + Build.DISPLAY);
    line("held RECORD_AUDIO=" + held("android.permission.RECORD_AUDIO") + " INTERNET=" + held("android.permission.INTERNET"));
    try {
      line("setting voice_recognition_service=" + Settings.Secure.getString(getContentResolver(), "voice_recognition_service"));
    } catch (RuntimeException e) {
      line("setting voice_recognition_service unreadable: " + e);
    }
    line("isRecognitionAvailable=" + SpeechRecognizer.isRecognitionAvailable(this));
    boolean onDevice = SpeechRecognizer.isOnDeviceRecognitionAvailable(this);
    line("isOnDeviceRecognitionAvailable=" + onDevice);

    PackageManager pm = getPackageManager();
    List<ResolveInfo> services = pm.queryIntentServices(new Intent(RecognitionService.SERVICE_INTERFACE), 0);
    line("services android.speech.RecognitionService: " + services.size());
    for (ResolveInfo ri : services) {
      line("  service " + component(ri).flattenToShortString() + " label=\"" + ri.loadLabel(pm) + "\" version=" + version(ri.serviceInfo.packageName));
    }
    List<ResolveInfo> samsung = pm.queryIntentServices(new Intent("android.intellivoiceservice.speech.RecognitionService"), 0);
    line("services android.intellivoiceservice.speech.RecognitionService (Samsung, not Android's interface): " + samsung.size());
    for (ResolveInfo ri : samsung) line("  service " + component(ri).flattenToShortString() + " permission=" + ri.serviceInfo.permission);
    for (ResolveInfo ri : pm.queryIntentActivities(new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH), 0)) {
      line("  activity RECOGNIZE_SPEECH " + new ComponentName(ri.activityInfo.packageName, ri.activityInfo.name).flattenToShortString());
    }
    Intent details = RecognizerIntent.getVoiceDetailsIntent(this);
    line("getVoiceDetailsIntent=" + (details == null ? "null" : String.valueOf(details.getComponent())));

    // checkRecognitionSupport on every recogniser: what is installed, pending, downloadable and online
    for (String lang : LANGUAGES) check("default", SpeechRecognizer.createSpeechRecognizer(this), lang);
    if (onDevice) for (String lang : LANGUAGES) check("on-device", SpeechRecognizer.createOnDeviceSpeechRecognizer(this), lang);
    for (ResolveInfo ri : services) {
      ComponentName cn = component(ri);
      for (String lang : LANGUAGES) check(cn.flattenToShortString(), SpeechRecognizer.createSpeechRecognizer(this, cn), lang);
    }
    for (ResolveInfo ri : samsung) {
      ComponentName cn = component(ri);
      check("samsung-through-android-api " + cn.flattenToShortString(), SpeechRecognizer.createSpeechRecognizer(this, cn), "ar-JO");
    }

    // The older way: each recogniser's language-details receiver
    for (ResolveInfo ri : pm.queryBroadcastReceivers(new Intent(RecognizerIntent.ACTION_GET_LANGUAGE_DETAILS), 0)) {
      ComponentName cn = new ComponentName(ri.activityInfo.packageName, ri.activityInfo.name);
      askDetails(cn);
    }

    samsungProvider();
    main.postDelayed(this::end, 20000);
  }

  private void check(String who, SpeechRecognizer recognizer, String lang) {
    recognizers.add(recognizer);
    Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
    intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
    if (lang != null) intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang);
    String label = "support " + who + " lang=" + lang;
    pending++;
    try {
      recognizer.checkRecognitionSupport(intent, getMainExecutor(), new RecognitionSupportCallback() {
        @Override
        public void onSupportResult(RecognitionSupport s) {
          pending--;
          List<String> installed = s.getInstalledOnDeviceLanguages();
          List<String> pendingDl = s.getPendingOnDeviceLanguages();
          List<String> supported = s.getSupportedOnDeviceLanguages();
          List<String> online = s.getOnlineLanguages();
          line(label + " ARABIC installed=" + arabic(installed) + " pending=" + arabic(pendingDl) + " downloadable=" + arabic(supported) + " online=" + arabic(online));
          line(label + " ALL installed=" + installed + " pending=" + pendingDl + " downloadable=" + supported + " online=" + online);
        }

        @Override
        public void onError(int error) {
          pending--;
          line(label + " ERROR " + error + " " + errorName(error));
        }
      });
    } catch (RuntimeException e) {
      pending--;
      line(label + " THREW " + e);
    }
  }

  private void askDetails(ComponentName cn) {
    pending++;
    Intent intent = new Intent(RecognizerIntent.ACTION_GET_LANGUAGE_DETAILS).setComponent(cn);
    sendOrderedBroadcast(intent, null, new BroadcastReceiver() {
      @Override
      public void onReceive(Context context, Intent result) {
        pending--;
        Bundle extras = getResultExtras(true);
        ArrayList<String> languages = extras.getStringArrayList(RecognizerIntent.EXTRA_SUPPORTED_LANGUAGES);
        String label = "details " + cn.flattenToShortString();
        line(label + " code=" + getResultCode() + " preference=" + extras.getString(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE)
            + " ARABIC supported=" + arabic(languages));
        line(label + " keys=" + extras.keySet() + " ALL supported=" + languages);
      }
    }, main, Activity.RESULT_OK, null, null);
  }

  /** Samsung's speech config provider: does it serve an ordinary app at all? */
  private void samsungProvider() {
    Uri uri = Uri.parse("content://" + SAMSUNG + ".ai.speech");
    for (String method : new String[] {"get_locale_list", "getLocaleList"}) {
      try {
        Bundle answer = getContentResolver().call(uri, method, null, null);
        line("samsung provider call " + method + " -> " + describe(answer));
      } catch (RuntimeException e) {
        line("samsung provider call " + method + " THREW " + e);
      }
    }
  }

  private void end() {
    line("END unanswered=" + pending);
    for (SpeechRecognizer recognizer : recognizers) recognizer.destroy();
    recognizers.clear();
  }

  private boolean held(String permission) {
    return checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
  }

  private static ComponentName component(ResolveInfo ri) {
    return new ComponentName(ri.serviceInfo.packageName, ri.serviceInfo.name);
  }

  private String version(String pkg) {
    try {
      return getPackageManager().getPackageInfo(pkg, 0).versionName;
    } catch (PackageManager.NameNotFoundException e) {
      return "?";
    }
  }

  private static List<String> arabic(List<String> tags) {
    List<String> out = new ArrayList<>();
    if (tags == null) return null;
    for (String tag : tags) if (tag.toLowerCase().startsWith("ar")) out.add(tag);
    return out;
  }

  private static String describe(Bundle b) {
    if (b == null) return "null";
    StringBuilder s = new StringBuilder("{");
    for (String key : b.keySet()) s.append(key).append('=').append(String.valueOf(b.get(key))).append("; ");
    return s.append('}').toString();
  }

  private static String errorName(int error) {
    switch (error) {
      case SpeechRecognizer.ERROR_NETWORK_TIMEOUT: return "NETWORK_TIMEOUT";
      case SpeechRecognizer.ERROR_NETWORK: return "NETWORK";
      case SpeechRecognizer.ERROR_AUDIO: return "AUDIO";
      case SpeechRecognizer.ERROR_SERVER: return "SERVER";
      case SpeechRecognizer.ERROR_CLIENT: return "CLIENT";
      case SpeechRecognizer.ERROR_SPEECH_TIMEOUT: return "SPEECH_TIMEOUT";
      case SpeechRecognizer.ERROR_NO_MATCH: return "NO_MATCH";
      case SpeechRecognizer.ERROR_RECOGNIZER_BUSY: return "RECOGNIZER_BUSY";
      case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS: return "INSUFFICIENT_PERMISSIONS";
      case SpeechRecognizer.ERROR_TOO_MANY_REQUESTS: return "TOO_MANY_REQUESTS";
      case SpeechRecognizer.ERROR_SERVER_DISCONNECTED: return "SERVER_DISCONNECTED";
      case SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED: return "LANGUAGE_NOT_SUPPORTED";
      case SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE: return "LANGUAGE_UNAVAILABLE";
      case SpeechRecognizer.ERROR_CANNOT_CHECK_SUPPORT: return "CANNOT_CHECK_SUPPORT";
      case SpeechRecognizer.ERROR_CANNOT_LISTEN_TO_DOWNLOAD_EVENTS: return "CANNOT_LISTEN_TO_DOWNLOAD_EVENTS";
      default: return "UNKNOWN";
    }
  }
}
