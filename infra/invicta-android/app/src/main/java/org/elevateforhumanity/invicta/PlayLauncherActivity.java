package org.elevateforhumanity.invicta;

import android.content.Intent;
import android.net.Uri;
import com.google.androidbrowserhelper.trusted.LauncherActivity;

/** Invicta's Play-distributed app enters only the consumption-only surface.
 * The website's normal direct checkout remains a separate browser experience.
 * Explicit inbound intents cannot substitute an arbitrary URL or local file. */
public final class PlayLauncherActivity extends LauncherActivity {
    private static final Uri PLAY_HOME = Uri.parse(
        "https://www.elevateforhumanity.org/apps/invicta/play");

    @Override
    protected Uri getUrlForIntent(Intent intent) {
        return PLAY_HOME;
    }
}
