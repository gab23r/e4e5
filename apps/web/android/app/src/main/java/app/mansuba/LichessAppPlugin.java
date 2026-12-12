package app.mansuba;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Hands a PGN to the official Lichess app (org.lichess.mobileV2), which opens shared text in its
 * analysis board. Rejects when the app is not installed, so the web side falls back to the URL.
 */
@CapacitorPlugin(name = "LichessApp")
public class LichessAppPlugin extends Plugin {
    private static final String LICHESS_PACKAGE = "org.lichess.mobileV2";

    @PluginMethod
    public void analyse(PluginCall call) {
        String pgn = call.getString("pgn");
        if (pgn == null || pgn.isEmpty()) {
            call.reject("pgn is required");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_SEND);
        intent.setType("text/plain");
        intent.putExtra(Intent.EXTRA_TEXT, pgn);
        intent.setPackage(LICHESS_PACKAGE);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getActivity().startActivity(intent);
            call.resolve(new JSObject());
        } catch (ActivityNotFoundException e) {
            call.reject("Lichess app not installed", "NOT_INSTALLED");
        }
    }
}
