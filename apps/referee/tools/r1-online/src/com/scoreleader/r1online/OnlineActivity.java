package com.scoreleader.r1online;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Typeface;
import android.media.AudioFormat;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import android.provider.Settings;
import android.speech.RecognitionListener;
import android.speech.RecognitionSupport;
import android.speech.RecognitionSupportCallback;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.util.Log;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/**
 * R1: Android's own speech recogniser, online, in Palestinian Arabic (ar-PS), with the sentences and invented players of
 * docs/voice-sentences.tsv, which the build puts in the app.
 *
 * Nothing is sent unless the owner allowed it twice: once with the launch flag (adb ... --es consent silence|spoken),
 * and once with Agree on the screen, which says what will be sent. Launched without the flag it only asks Android which
 * languages the recogniser reports (as R0 did): no listening, no audio, nothing sent. This app has no INTERNET permission;
 * the recogniser service (Speech Services by Google on the test phone) does any sending itself.
 *
 *  - consent=silence: about 3 seconds of generated silence per language, through EXTRA_AUDIO_SOURCE. Not the microphone.
 *    Its answer tells whether the service takes the language: "not supported" (12, 13) or "heard nothing" (6, 7).
 *  - consent=spoken: the silence check, then each sentence of the list spoken into the microphone once, then 2 minutes
 *    of back-to-back sessions for the gaps that continuous listening would have.
 *
 * The sentences come back as the list with the columns heard and ms added (and what went wrong), the table that
 * `npm run score:voice -- r1.tsv --rules --by kind,dialect` scores with the web app's own rules. Everything else goes to a
 * log file and to logcat (tag R1ONLINE). Text only: no audio is kept.
 */
public class OnlineActivity extends Activity {
  static final String TAG = "R1ONLINE";
  static final String[] CHECK_LANGUAGES = {"ar-PS", "ar-JO", "ar-SA", "ar-EG", "ar", "en-US"};
  /** The silence check; en-US is the control, which the service is known to take. */
  static final String[] SILENCE_LANGUAGES = {"ar-PS", "ar-JO", "ar-SA", "en-US"};
  static final long TRIAL_TIMEOUT_MS = 20_000;
  static final long CONTINUOUS_MS = 120_000;
  static final String ADDED_COLUMNS = "heard\tms\terror\tready_ms\tfirst_partial_ms\talternatives\tlang";

  private final Handler main = new Handler(Looper.getMainLooper());
  private TextView status;
  private TextView sentenceView;
  private LinearLayout buttons;
  private OutputStream log;
  private OutputStream table;
  private String consent = "";
  private String language = "ar-PS";
  /** The list's lines before the first sentence (comments, players, header), and its sentences, as they are. */
  private final List<String> head = new ArrayList<>();
  private final List<String[]> sentences = new ArrayList<>();
  private int sayColumn = -1;
  private int next = 0;
  private final List<Long> latencies = new ArrayList<>();
  private int heard, nothing, errors;

  @Override
  protected void onCreate(Bundle saved) {
    super.onCreate(saved);
    String flag = getIntent().getStringExtra("consent");
    if ("silence".equals(flag) || "spoken".equals(flag)) consent = flag;
    String lang = getIntent().getStringExtra("lang");
    if (lang != null && lang.startsWith("ar")) language = lang;
    buildScreen();
    log = open("r1-log", "txt");
    readSentences();
    log("start\tsdk=" + Build.VERSION.SDK_INT + "\tmodel=" + Build.MODEL + "\tconsent=" + (consent.isEmpty() ? "none" : consent)
      + "\tlang=" + language + "\tsentences=" + sentences.size());
    log("check\tdefault\t" + Settings.Secure.getString(getContentResolver(), "voice_recognition_service"));
    log("check\tavailable\t" + SpeechRecognizer.isRecognitionAvailable(this));
    check(0);
  }

  // ---- The check: nothing is heard or sent ----

  private void check(int index) {
    if (index >= CHECK_LANGUAGES.length) {
      log("check\tend");
      offerConsentedSteps();
      return;
    }
    String lang = CHECK_LANGUAGES[index];
    SpeechRecognizer recognizer = SpeechRecognizer.createSpeechRecognizer(this);
    boolean[] done = {false};
    recognizer.checkRecognitionSupport(recognitionIntent(lang), getMainExecutor(), new RecognitionSupportCallback() {
      @Override public void onSupportResult(RecognitionSupport support) {
        if (done[0]) return;
        done[0] = true;
        log("check\t" + lang + "\tinstalled=" + arabic(support.getInstalledOnDeviceLanguages())
          + "\tpending=" + arabic(support.getPendingOnDeviceLanguages())
          + "\tdownloadable=" + arabic(support.getSupportedOnDeviceLanguages())
          + "\tonline=" + support.getOnlineLanguages());
        recognizer.destroy();
        check(index + 1);
      }
      @Override public void onError(int error) {
        if (done[0]) return;
        done[0] = true;
        log("check\t" + lang + "\terror=" + error + " " + errorName(error));
        recognizer.destroy();
        check(index + 1);
      }
    });
  }

  /** How many languages, and which of them are Arabic or the en-US control. */
  private static String arabic(List<String> languages) {
    List<String> found = new ArrayList<>();
    for (String language : languages) if (language.startsWith("ar") || language.startsWith("en-US")) found.add(language);
    return languages.size() + ":" + found;
  }

  // ---- The consent ----

  private void offerConsentedSteps() {
    if (consent.isEmpty()) {
      status.setText("Check done. Nothing was heard or sent.\nNo consent flag, so nothing else can run.");
      return;
    }
    String what = "silence".equals(consent)
      ? "Level 1, silence: about 3 seconds of generated silence for each of ar-PS, ar-JO, ar-SA and en-US goes to the phone's "
        + "speech service (Speech Services by Google), which sends it to Google to recognise. No microphone. Free."
      : "Level 2, spoken: the silence check, then the microphone is on while you read each of the " + sentences.size()
        + " test sentences with invented player names once, and then for 2 minutes of free speech. The speech service sends "
        + "that audio to Google to recognise. Free.";
    new AlertDialog.Builder(this)
      .setTitle("Send to Google?")
      .setMessage(what + "\n\nOnly the text answers are kept, on this phone. Agree only if the owner has allowed this test.")
      .setCancelable(false)
      .setNegativeButton("No", (dialog, which) -> {
        log("consent\trefused on screen");
        status.setText("Refused. Nothing was sent.");
      })
      .setPositiveButton("Agree", (dialog, which) -> {
        log("consent\tagreed on screen\t" + consent);
        silence(0);
      })
      .show();
  }

  // ---- Level 1: silence, not the microphone ----

  private void silence(int index) {
    if (index >= SILENCE_LANGUAGES.length) {
      log("silence\tend");
      if ("spoken".equals(consent)) askMicrophone();
      else status.setText("Silence check done. See the log.");
      return;
    }
    String lang = SILENCE_LANGUAGES[index];
    status.setText("Silence check: " + lang);
    ParcelFileDescriptor[] pipe;
    try {
      pipe = ParcelFileDescriptor.createPipe();
    } catch (IOException e) {
      log("silence\t" + lang + "\tpipe failed\t" + e);
      return;
    }
    ParcelFileDescriptor readEnd = pipe[0];
    ParcelFileDescriptor writeEnd = pipe[1];
    new Thread(() -> {
      // 16 kHz, mono, 16-bit: 3200 bytes are 100 ms. Written in real time, 3 seconds.
      try (OutputStream out = new ParcelFileDescriptor.AutoCloseOutputStream(writeEnd)) {
        byte[] zeros = new byte[3200];
        for (int k = 0; k < 30; k++) {
          out.write(zeros);
          Thread.sleep(100);
        }
      } catch (IOException | InterruptedException e) {
        Log.i(TAG, "silence writer ended: " + e);
      }
    }).start();
    Intent intent = recognitionIntent(lang);
    intent.putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE, readEnd);
    intent.putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT, 1);
    intent.putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING, AudioFormat.ENCODING_PCM_16BIT);
    intent.putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE, 16000);
    trial(intent, result -> {
      try {
        readEnd.close();
      } catch (IOException ignored) {
        // already closed
      }
      String verdict = result.error == 12 || result.error == 13 ? "LANGUAGE NOT TAKEN"
        : result.error == 6 || result.error == 7 || result.error == 0 ? "language taken (heard nothing, or text)"
        : "unclear";
      log("silence\t" + lang + "\t" + verdict + "\t" + result.describe());
      silence(index + 1);
    });
  }

  // ---- Level 2: the list's sentences, spoken ----

  private void askMicrophone() {
    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) startSentences();
    else requestPermissions(new String[] {Manifest.permission.RECORD_AUDIO}, 1);
  }

  @Override
  public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
    boolean granted = results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED;
    log("microphone\t" + (granted ? "granted" : "refused"));
    if (granted) startSentences();
    else status.setText("No microphone. Nothing spoken was sent.");
  }

  private void startSentences() {
    table = open("r1", "tsv");
    for (String line : head) write(table, line.startsWith("id\t") ? line + "\t" + ADDED_COLUMNS : line);
    showSentence();
  }

  private void showSentence() {
    buttons.removeAllViews();
    if (next >= sentences.size()) {
      summary();
      addButton("Continuous, 2 minutes", v -> continuous(SystemClock.elapsedRealtime(), 0, -1));
      sentenceView.setText("—");
      return;
    }
    String[] row = sentences.get(next);
    sentenceView.setText(row[sayColumn]);
    status.setText((next + 1) + " of " + sentences.size() + " (" + row[0] + "): tap Speak, then say the words above, once.");
    addButton("Speak", v -> {
      buttons.removeAllViews();
      status.setText("Listening…");
      trial(recognitionIntent(language), result -> {
        record(row, result);
        next++;
        showSentence();
      });
    });
    addButton("Skip", v -> {
      // An empty "heard" is a row not tried: the scorer leaves it out
      write(table, String.join("\t", row) + "\t\t\tskipped\t\t\t\t" + language);
      log("spoken\t" + row[0] + "\tskipped");
      next++;
      showSentence();
    });
  }

  private void record(String[] row, Result result) {
    String top = result.texts.isEmpty() ? "" : clean(result.texts.get(0));
    if (top.isEmpty()) nothing++;
    else heard++;
    if (result.error != 0) errors++;
    if (result.latency() >= 0) latencies.add(result.latency());
    // "-": nothing was heard (the scorer's word for it)
    write(table, String.join("\t", row) + "\t" + (top.isEmpty() ? "-" : top) + "\t" + (result.latency() >= 0 ? result.latency() : "")
      + "\t" + (result.error == 0 ? "" : result.error + " " + errorName(result.error)) + "\t" + result.ready + "\t" + result.firstPartial
      + "\t" + clean(result.alternatives()) + "\t" + language);
    log("spoken\t" + row[0] + "\t" + result.describe());
  }

  private void summary() {
    List<Long> sorted = new ArrayList<>(latencies);
    Collections.sort(sorted);
    String median = sorted.isEmpty() ? "-" : String.valueOf(sorted.get(sorted.size() / 2));
    String p90 = sorted.isEmpty() ? "-" : String.valueOf(sorted.get(Math.min(sorted.size() - 1, (int) Math.ceil(sorted.size() * 0.9) - 1)));
    String line = "heard=" + heard + "\tnothing=" + nothing + "\terrors=" + errors + "\tend_of_speech_to_text_ms median=" + median + " p90=" + p90;
    log("summary\t" + line);
    status.setText("Done: " + line.replace('\t', '\n') + "\nThe table: npm run score:voice -- r1.tsv --rules --by kind,dialect");
  }

  // ---- Level 2: back-to-back sessions, as continuous listening would need ----

  private void continuous(long began, int sessions, long lastEnded) {
    buttons.removeAllViews();
    long now = SystemClock.elapsedRealtime();
    if (now - began >= CONTINUOUS_MS) {
      log("continuous\tend\tsessions=" + sessions);
      status.setText("Continuous done: " + sessions + " sessions. See the log.");
      return;
    }
    sentenceView.setText("…");
    status.setText("Continuous: say sentences from the list, in any order, with pauses. " + ((CONTINUOUS_MS - (now - began)) / 1000) + " s left");
    long startedAt = now;
    trial(recognitionIntent(language), result -> {
      // The gap: from the end of the last session to this one being ready to hear again
      long gap = lastEnded < 0 || result.ready < 0 ? -1 : (startedAt + result.ready) - lastEnded;
      log("continuous\t" + (sessions + 1) + "\tgap_ms=" + gap + "\t" + result.describe());
      continuous(began, sessions + 1, SystemClock.elapsedRealtime());
    });
  }

  // ---- One recognition, with its times ----

  interface Done {
    void done(Result result);
  }

  /** Milliseconds from startListening, -1 when it did not happen. */
  static class Result {
    long ready = -1, begin = -1, end = -1, firstPartial = -1, result = -1;
    int error = 0;
    final List<String> texts = new ArrayList<>();
    float[] confidences;

    /** From the end of speech to the text: what the referee waits. */
    long latency() {
      return end >= 0 && result >= 0 ? result - end : -1;
    }

    String alternatives() {
      StringBuilder all = new StringBuilder();
      for (int i = 0; i < texts.size(); i++) {
        if (i > 0) all.append(" | ");
        all.append(texts.get(i));
        if (confidences != null && i < confidences.length) all.append(String.format(Locale.ROOT, " (%.2f)", confidences[i]));
      }
      return all.toString();
    }

    String describe() {
      return "error=" + error + (error == 0 ? "" : " " + errorName(error)) + "\tready=" + ready + "\tbegin=" + begin + "\tend=" + end
        + "\tfirst_partial=" + firstPartial + "\tresult=" + result + "\tend_to_result=" + latency() + "\ttexts=" + alternatives();
    }
  }

  private void trial(Intent intent, Done onDone) {
    SpeechRecognizer recognizer = SpeechRecognizer.createSpeechRecognizer(this);
    Result r = new Result();
    long start = SystemClock.elapsedRealtime();
    boolean[] finished = {false};
    Runnable finish = () -> {
      if (finished[0]) return;
      finished[0] = true;
      recognizer.destroy();
      onDone.done(r);
    };
    Runnable timeout = () -> {
      if (finished[0]) return;
      log("trial\ttimeout after " + TRIAL_TIMEOUT_MS + " ms");
      r.error = -1;
      recognizer.cancel();
      finish.run();
    };
    main.postDelayed(timeout, TRIAL_TIMEOUT_MS);
    recognizer.setRecognitionListener(new RecognitionListener() {
      long at() {
        return SystemClock.elapsedRealtime() - start;
      }
      @Override public void onReadyForSpeech(Bundle params) {
        if (r.ready < 0) r.ready = at();
      }
      @Override public void onBeginningOfSpeech() {
        if (r.begin < 0) r.begin = at();
      }
      @Override public void onRmsChanged(float rms) {}
      @Override public void onBufferReceived(byte[] buffer) {}
      @Override public void onEndOfSpeech() {
        if (r.end < 0) r.end = at();
      }
      @Override public void onError(int error) {
        if (finished[0]) return;
        r.error = error;
        r.result = at();
        main.removeCallbacks(timeout);
        finish.run();
      }
      @Override public void onResults(Bundle results) {
        if (finished[0]) return;
        r.result = at();
        List<String> texts = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        if (texts != null) r.texts.addAll(texts);
        r.confidences = results.getFloatArray(SpeechRecognizer.CONFIDENCE_SCORES);
        main.removeCallbacks(timeout);
        finish.run();
      }
      @Override public void onPartialResults(Bundle partial) {
        List<String> texts = partial.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        if (r.firstPartial < 0 && texts != null && !texts.isEmpty() && !texts.get(0).isEmpty()) r.firstPartial = at();
      }
      @Override public void onEvent(int type, Bundle params) {}
    });
    recognizer.startListening(intent);
  }

  private static Intent recognitionIntent(String lang) {
    Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
    intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
    intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang);
    intent.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, false);
    intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
    intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5);
    return intent;
  }

  static String errorName(int error) {
    switch (error) {
      case -1: return "TIMEOUT_HERE";
      case 1: return "NETWORK_TIMEOUT";
      case 2: return "NETWORK";
      case 3: return "AUDIO";
      case 4: return "SERVER";
      case 5: return "CLIENT";
      case 6: return "SPEECH_TIMEOUT";
      case 7: return "NO_MATCH";
      case 8: return "RECOGNIZER_BUSY";
      case 9: return "INSUFFICIENT_PERMISSIONS";
      case 10: return "TOO_MANY_REQUESTS";
      case 11: return "SERVER_DISCONNECTED";
      case 12: return "LANGUAGE_NOT_SUPPORTED";
      case 13: return "LANGUAGE_UNAVAILABLE";
      case 14: return "CANNOT_CHECK_SUPPORT";
      case 15: return "CANNOT_LISTEN_TO_DOWNLOAD_EVENTS";
      default: return "OTHER";
    }
  }

  // ---- The list, the screen and the files ----

  /** docs/voice-sentences.tsv as the build put it in the app: everything up to and with the header as it is, then the sentences. */
  private void readSentences() {
    try (BufferedReader reader = new BufferedReader(new InputStreamReader(getAssets().open("voice-sentences.tsv"), StandardCharsets.UTF_8))) {
      String line;
      while ((line = reader.readLine()) != null) {
        line = line.replace("﻿", "");
        if (sayColumn < 0) {
          head.add(line);
          if (line.startsWith("id\t")) sayColumn = java.util.Arrays.asList(line.split("\t")).indexOf("say");
        } else if (!line.trim().isEmpty() && !line.startsWith("#")) {
          sentences.add(line.split("\t", -1));
        }
      }
    } catch (IOException e) {
      Log.w(TAG, "no sentences: " + e);
    }
    if (sayColumn < 0) sentences.clear();
  }

  /** One line in a cell: no tabs or line breaks from a recogniser. */
  private static String clean(String text) {
    return text.replace('\t', ' ').replace('\n', ' ').replace('\r', ' ').trim();
  }

  private void buildScreen() {
    LinearLayout column = new LinearLayout(this);
    column.setOrientation(LinearLayout.VERTICAL);
    column.setPadding(32, 48, 32, 32);
    TextView title = new TextView(this);
    title.setText("R1 online test" + (consent.isEmpty() ? " — check only" : " — consent: " + consent));
    title.setTextSize(20);
    title.setTypeface(Typeface.DEFAULT_BOLD);
    column.addView(title);
    sentenceView = new TextView(this);
    sentenceView.setTextSize(34);
    sentenceView.setTypeface(Typeface.DEFAULT_BOLD);
    sentenceView.setPadding(0, 32, 0, 32);
    column.addView(sentenceView);
    status = new TextView(this);
    status.setTextSize(17);
    status.setText("Checking what the recogniser reports…");
    column.addView(status);
    buttons = new LinearLayout(this);
    buttons.setOrientation(LinearLayout.VERTICAL);
    column.addView(buttons);
    ScrollView scroll = new ScrollView(this);
    scroll.addView(column);
    setContentView(scroll);
  }

  private void addButton(String label, View.OnClickListener onClick) {
    Button button = new Button(this);
    button.setText(label);
    button.setTextSize(22);
    button.setOnClickListener(onClick);
    buttons.addView(button);
  }

  /** A new file in the app's own folder, which adb can pull: /sdcard/Android/data/com.scoreleader.r1online/files. */
  private OutputStream open(String name, String extension) {
    File folder = getExternalFilesDir(null);
    if (folder == null) return null;
    File file = new File(folder, name + "-" + new SimpleDateFormat("yyyyMMdd-HHmmss", Locale.ROOT).format(new Date()) + "." + extension);
    try {
      Log.i(TAG, "file\t" + file);
      return new FileOutputStream(file);
    } catch (IOException e) {
      Log.w(TAG, "no file: " + e);
      return null;
    }
  }

  private static void write(OutputStream out, String line) {
    if (out == null) return;
    try {
      out.write((line + "\n").getBytes(StandardCharsets.UTF_8));
      out.flush();
    } catch (IOException e) {
      Log.w(TAG, "write failed: " + e);
    }
  }

  private void log(String line) {
    Log.i(TAG, line);
    write(log, line);
  }

  @Override
  protected void onDestroy() {
    for (OutputStream out : new OutputStream[] {log, table}) {
      try {
        if (out != null) out.close();
      } catch (IOException ignored) {
        // closing
      }
    }
    super.onDestroy();
  }
}
