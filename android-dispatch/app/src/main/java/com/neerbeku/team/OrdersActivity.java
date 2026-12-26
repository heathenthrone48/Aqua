package com.neerbeku.team;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.DatePickerDialog;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.widget.*;
import org.json.*;
import javax.net.ssl.HttpsURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.io.*;
import java.text.*;
import java.util.*;

public class OrdersActivity extends Activity {
    private static final String PRODUCTION = "https://neerbeku.com";
    private static final String SESSION_COOKIE = "__Host-neerbeku_session";
    private static final String GOOGLE_ID = "com.google.android.libraries.identity.googleid.";
    private static final String GOOGLE_TYPE = GOOGLE_ID + "TYPE_GOOGLE_ID_TOKEN_CREDENTIAL";
    private static final int INK = 0xff0f172a, BLUE = 0xff0369a1, MUTED = 0xff475569;
    private static final int PAPER = 0xfff0f9ff, WHITE = Color.WHITE;
    private static final int GREEN = 0xffdef4ed, RED = 0xffffe8ee, DECLINE_INK = 0xff9f1239;
    private static final int ICE = 0xffe0f2fe, ACCEPT_INK = 0xff145e50;
    private static final String[] STATES = {"Pending", "Accepted", "Declined"};
    private static final TimeZone STORE_ZONE = TimeZone.getTimeZone("Asia/Kolkata");
    private Calendar day = today();
    private LinearLayout root, body;
    private int selection, loadGeneration;
    private boolean live, loading, readOnly, timeline, reviewing, demo = true, disconnected;
    private final android.os.Handler handler = new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable sync = new Runnable() {
        @Override public void run() {
            if (!disconnected) load(credential);
            handler.postDelayed(this, 300_000);
        }
    };

    @Override protected void onStart() {
        super.onStart();
        handler.removeCallbacks(sync);
        handler.post(sync);
    }

    @Override protected void onStop() {
        handler.removeCallbacks(sync);
        super.onStop();
    }
    private String endpoint, credential, savedCredential, message = "";
    private final Set<String> saving = new HashSet<>();
    private final Map<String, String> confirmed = new HashMap<>();
    private JSONObject activeOrder;
    private JSONArray orders;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        getWindow().setStatusBarColor(PAPER);
        getWindow().setNavigationBarColor(PAPER);
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        orders = sampleOrders();
        root = column();
        root.setBackground(gradient(PAPER, 0xffffffff, 0));
        if (Build.VERSION.SDK_INT >= 30) {
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets bars = insets.getInsets(
                    WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                root.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return insets;
            });
        }
        setContentView(root);
        restoreConnection();
        if (credential != null) { demo = false; orders = new JSONArray(); }
        queue();
    }

    private JSONArray sampleOrders() {
        JSONArray samples = new JSONArray();
        String[] names = {"Meera Rao", "Arjun Patel", "Nisha Kumar"};
        String[] areas = {"Lakeview Apartments", "Maple Residency", "Parkside Villas"};
        try {
            for (int i = 0; i < names.length; i++) {
                int quantity = i + 1;
                JSONObject item = new JSONObject().put("name", "Bisleri 20L Can")
                    .put("quantity", quantity).put("lineTotal", quantity * 100);
                samples.put(new JSONObject().put("orderId", "DEMO-" + (104 - i))
                    .put("name", names[i]).put("address", "Flat 2" + i + " · " + areas[i])
                    .put("deliveryWindow", i < 2 ? "10 AM – 12 PM" : "2 PM – 4 PM")
                    .put("totalAmount", quantity * 100 + 20)
                    .put("createdAt", Math.max(day.getTimeInMillis() / 1000, System.currentTimeMillis() / 1000 - (i + 1) * 720))
                    .put("telegramStatus", i == 0 ? "failed" : "sent")
                    .put("items", new JSONArray().put(item))
                    .put("details", new JSONObject().put("deliveryFee", 20)
                        .put("paymentMethod", "Cash on delivery").put("notes", "Ring the doorbell")));
            }
        } catch (JSONException error) {
            throw new IllegalStateException(error);
        }
        return samples;
    }

    private ArrayList<JSONObject> dayOrders() {
        ArrayList<JSONObject> list = new ArrayList<>();
        for (int i = 0; i < orders.length(); i++) {
            JSONObject order = orders.optJSONObject(i);
            if (order != null) list.add(order);
        }
        Collections.sort(list, (left, right) -> Long.compare(left.optLong("createdAt"), right.optLong("createdAt")));
        return list;
    }

    private void queue() {
        activeOrder = null;
        reviewing = false;
        page();
        ArrayList<JSONObject> list = dayOrders();
        int[] counts = new int[STATES.length];
        for (JSONObject order : list) counts[state(order)]++;

        LinearLayout bar = row();
        if (timeline) bar.addView(icon("‹", "Back to dispatch", () -> { timeline = false; queue(); }));
        bar.addView(label(timeline ? "Delivery timeline" : "NeerBeku", timeline ? 25 : 26, INK, true), weight());
        bar.addView(connectionStatus());
        if (timeline) bar.addView(icon("▦", "Choose date", this::pickDay));
        else {
            bar.addView(icon("⌕", "Search orders", this::searchOrders));
            bar.addView(icon("⋮", "Order menu", this::orderMenu));
        }
        body.addView(bar);
        if (timeline) add(body, dateStrip(), 18);
        else {
            LinearLayout title = row();
            title.addView(label(day.equals(today()) ? "Today" : "Orders", 42, INK, true), weight());
            SimpleDateFormat date = new SimpleDateFormat("d MMM", Locale.getDefault());
            date.setTimeZone(STORE_ZONE);
            title.addView(action("▦  " + date.format(day.getTime()), PAPER, INK, this::pickDay));
            add(body, title, 17);
            add(body, statusButtons(counts), 12);
            if (!day.equals(today())) add(body, action("Back to today", PAPER, BLUE, () -> chooseDay(today())), 4);
        }
        if (demo) add(body, label("Demo orders", 14, MUTED, true), 8);
        if (loading || !message.isEmpty()) {
            add(body, label(loading ? "Fetching orders…" : message, 14, MUTED, false), 8);
        }
        if (!timeline) {
            ArrayList<JSONObject> filtered = new ArrayList<>();
            for (JSONObject order : list) {
                if (state(order) == selection && matchesSearch(order)) filtered.add(order);
            }
            list = filtered;
        }
        renderDeliveryGroups(list);
        if (!timeline && counts[0] > 0 && !loading) {
            LinearLayout footer = column();
            pad(footer, 18, 8);
            TextView next = action("Review next  →", BLUE, WHITE, this::reviewNext);
            next.setTextSize(20);
            next.setMinimumHeight(dp(55));
            footer.addView(next);
            root.addView(footer);
        }
    }

    private String search = "";

    private TextView icon(String glyph, String description, Runnable action) {
        TextView view = action(glyph, PAPER, INK, action);
        view.setTextSize(26);
        view.setMinWidth(dp(48));
        view.setContentDescription(description);
        return view;
    }

    private View connectionStatus() {
        if (credential == null && !loading && message.isEmpty()) {
            return action("Connect", ICE, BLUE, this::connect);
        }
        String status = loading ? "Syncing" : disconnected || !live ? "Disconnected"
            : message.isEmpty() ? "Up to date" : "Sync delayed";
        int color = loading ? BLUE : disconnected || !live ? 0xffa33232
            : message.isEmpty() ? ACCEPT_INK : 0xff955600;
        LinearLayout pill = row();
        pad(pill, 7, 4);
        pill.setBackground(shape(WHITE, 16));
        View dot = new View(this);
        dot.setBackground(shape(color, 8));
        pill.addView(dot, new LinearLayout.LayoutParams(dp(8), dp(8)));
        TextView caption = label("  " + status, 12, color, true);
        pill.addView(caption);
        android.animation.ObjectAnimator pulse = android.animation.ObjectAnimator.ofFloat(dot, View.ALPHA, 1f, .4f);
        pulse.setDuration(950);
        pulse.setRepeatCount(android.animation.ValueAnimator.INFINITE);
        pulse.setRepeatMode(android.animation.ValueAnimator.REVERSE);
        dot.addOnAttachStateChangeListener(new View.OnAttachStateChangeListener() {
            @Override public void onViewAttachedToWindow(View view) {
                if (Build.VERSION.SDK_INT < 26 || android.animation.ValueAnimator.areAnimatorsEnabled()) pulse.start();
            }
            @Override public void onViewDetachedFromWindow(View view) { pulse.cancel(); }
        });
        return pill;
    }

    private void orderMenu() {
        ArrayList<String> options = new ArrayList<>();
        options.add("Delivery timeline");
        if (credential != null && !disconnected) options.add("Refresh orders");
        if (disconnected || !message.isEmpty()) options.add("Reconnect");
        if (credential != null) options.add("Sign out");
        new AlertDialog.Builder(this).setItems(options.toArray(new String[0]), (dialog, index) -> {
            switch (options.get(index)) {
                case "Delivery timeline": timeline = true; queue(); break;
                case "Refresh orders": load(credential); break;
                case "Reconnect":
                    if (credential == null || disconnected) connect(); else load(credential);
                    break;
                case "Sign out": signOut(); break;
            }
        }).show();
    }

    private View statusButtons(int[] counts) {
        LinearLayout buttons = row();
        int[] backgrounds = {ICE, GREEN, RED};
        int[] foregrounds = {BLUE, ACCEPT_INK, DECLINE_INK};
        for (int index = 0; index < STATES.length; index++) {
            final int status = index;
            boolean selected = selection == index;
            int foreground = foregrounds[index];
            TextView button = action(STATES[index] + "\n" + counts[index],
                backgrounds[index], foreground, () -> {
                    if (selection == status) return;
                    selection = status;
                    queue();
                });
            button.setSelected(selected);
            button.setMinimumHeight(dp(62));
            button.setContentDescription(STATES[index] + ", " + counts[index] +
                (counts[index] == 1 ? " order" : " orders"));
            GradientDrawable tile = shape(backgrounds[index], 15);
            tile.setStroke(dp(selected ? 2 : 1), selected ? foreground : Color.TRANSPARENT);
            button.setBackground(new RippleDrawable(ColorStateList.valueOf(0x2857134f), tile, null));
            LinearLayout.LayoutParams slot = new LinearLayout.LayoutParams(0, -1, 1);
            if (index > 0) slot.leftMargin = dp(7);
            buttons.addView(button, slot);
        }
        return buttons;
    }

    private void searchOrders() {
        EditText input = new EditText(this);
        input.setSingleLine(true);
        input.setText(search);
        input.setHint("Name, reference or address");
        new AlertDialog.Builder(this).setTitle("Search orders").setView(input)
            .setNeutralButton("Clear", (dialog, which) -> { search = ""; queue(); })
            .setPositiveButton("Search", (dialog, which) -> { search = input.getText().toString().trim(); queue(); })
            .setNegativeButton("Cancel", null).show();
    }

    private boolean matchesSearch(JSONObject order) {
        String query = search.toLowerCase(Locale.ROOT);
        return (order.optString("name") + " " + order.optString("orderId") + " " +
            order.optString("address")).toLowerCase(Locale.ROOT).contains(query);
    }

    private void divider(LinearLayout parent) {
        View line = new View(this);
        line.setBackgroundColor(0xffcfe7f3);
        parent.addView(line, new LinearLayout.LayoutParams(-1, dp(1)));
    }

    private View dateStrip() {
        LinearLayout dates = row();
        SimpleDateFormat format = new SimpleDateFormat("EEE", Locale.getDefault());
        format.setTimeZone(STORE_ZONE);
        Calendar monday = (Calendar) day.clone();
        monday.add(Calendar.DATE, -((day.get(Calendar.DAY_OF_WEEK) + 5) % 7));
        for (int i = 0; i < 7; i++) {
            Calendar date = (Calendar) monday.clone();
            date.add(Calendar.DATE, i);
            LinearLayout cell = column();
            TextView weekday = label(format.format(date.getTime()), 12, INK, false);
            weekday.setGravity(Gravity.CENTER);
            cell.addView(weekday);
            boolean selected = date.getTimeInMillis() == day.getTimeInMillis();
            TextView number = action(String.valueOf(date.get(Calendar.DAY_OF_MONTH)),
                selected ? BLUE : PAPER, selected ? WHITE : INK, () -> chooseDay(date));
            number.setContentDescription(format.format(date.getTime()) + " " + date.get(Calendar.DAY_OF_MONTH));
            number.setEnabled(!date.after(today()));
            if (!number.isEnabled()) number.setAlpha(0.5f);
            cell.addView(number);
            dates.addView(cell, weight());
        }
        return dates;
    }

    private void renderDeliveryGroups(ArrayList<JSONObject> list) {
        if (timeline) divider(body);
        Map<String, ArrayList<JSONObject>> windows = new LinkedHashMap<>();
        for (JSONObject order : list) {
            String window = order.optString("deliveryWindow", "").trim();
            if (window.isEmpty()) window = "Time to be arranged";
            if (!windows.containsKey(window)) windows.put(window, new ArrayList<>());
            windows.get(window).add(order);
        }
        for (Map.Entry<String, ArrayList<JSONObject>> slot : windows.entrySet()) {
            TextView heading = label(slot.getKey(), 16, INK, true);
            heading.setBackground(shape(ICE, 13));
            pad(heading, 11, 5);
            LinearLayout.LayoutParams headingLayout = new LinearLayout.LayoutParams(-2, -2);
            headingLayout.topMargin = dp(16);
            body.addView(heading, headingLayout);
            for (JSONObject order : slot.getValue()) {
                LinearLayout row = row();
                TextView node = label("○", 23, BLUE, true);
                node.setGravity(Gravity.CENTER);
                node.setBackground(new android.graphics.drawable.Drawable() {
                    public void draw(android.graphics.Canvas canvas) {
                        android.graphics.Paint paint = new android.graphics.Paint(3);
                        paint.setColor(0xffbae6fd);
                        float x = getBounds().exactCenterX();
                        canvas.drawLine(x, 0, x, getBounds().bottom, paint);
                    }
                    public void setAlpha(int alpha) {}
                    public void setColorFilter(android.graphics.ColorFilter filter) {}
                    public int getOpacity() { return android.graphics.PixelFormat.TRANSLUCENT; }
                });
                node.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
                row.addView(node, new LinearLayout.LayoutParams(dp(25), -1));
                row.addView(card(order), weight());
                add(body, row, 6);
            }
        }
        if (list.isEmpty() && !loading && message.isEmpty()) add(body,
            label(timeline ? "No deliveries for this day" : search.isEmpty() ?
                "No " + STATES[selection].toLowerCase(Locale.ROOT) + " orders" : "No matching orders",
                18, MUTED, true), 18);
    }

    private void reviewNext() {
        for (JSONObject order : dayOrders()) {
            if (state(order) == 0) {
                reviewing = true;
                details(order);
                return;
            }
        }
        queue();
    }

    private static Calendar today() {
        Calendar date = Calendar.getInstance(STORE_ZONE);
        date.set(Calendar.HOUR_OF_DAY, 0);
        date.set(Calendar.MINUTE, 0);
        date.set(Calendar.SECOND, 0);
        date.set(Calendar.MILLISECOND, 0);
        return date;
    }

    private View dayNavigation() {
        LinearLayout dates = row();
        boolean current = day.equals(today());
        TextView previous = action("‹", ICE, BLUE, () -> moveDay(-1));
        previous.setContentDescription("Previous day");
        dates.addView(previous, new LinearLayout.LayoutParams(dp(48), -2));
        SimpleDateFormat format = new SimpleDateFormat("EEE, d MMM yyyy", Locale.getDefault());
        format.setTimeZone(STORE_ZONE);
        TextView date = action((current ? "Today  ·  " : "") + format.format(day.getTime()),
            WHITE, INK, this::pickDay);
        date.setContentDescription(date.getText() + ", choose order date");
        LinearLayout.LayoutParams middle = weight();
        middle.setMargins(dp(6), 0, dp(6), 0);
        dates.addView(date, middle);
        TextView next = action("›", ICE, BLUE, () -> moveDay(1));
        next.setContentDescription("Next day");

        dates.addView(next, new LinearLayout.LayoutParams(dp(48), -2));
        LinearLayout area = column();
        area.addView(dates);
        if (!current) add(area, action("Back to today", ICE, BLUE, () -> chooseDay(today())), 6);
        return area;
    }

    private void moveDay(int delta) {
        Calendar target = (Calendar) day.clone();
        target.add(Calendar.DATE, delta);
        chooseDay(target);
    }

    private void pickDay() {
        DatePickerDialog picker = new DatePickerDialog(this, (view, year, month, date) -> {
            Calendar target = today();
            target.set(year, month, date);
            chooseDay(target);
        }, day.get(Calendar.YEAR), day.get(Calendar.MONTH), day.get(Calendar.DAY_OF_MONTH));
        picker.getDatePicker().setMaxDate(System.currentTimeMillis() + 86400000L);
        picker.show();
    }

    private void chooseDay(Calendar target) {
        if (target.equals(day)) return;
        day = target;
        ++loadGeneration;
        loading = false;
        message = "";
        selection = 0;
        demo = credential == null && !disconnected;
        orders = demo ? sampleOrders() : new JSONArray();
        if (credential != null && !disconnected) load(credential); else queue();
    }

    private View card(JSONObject order) {
        LinearLayout card = row();
        pad(card, 12, 10);
        card.setMinimumHeight(dp(70));
        card.setBackground(shape(state(order) == 0 ? 0xffe0f2fe : 0xfff0f9ff, 15));
        LinearLayout info = column();
        info.addView(label(order.optString("name", "Customer"), 19, INK, true));
        if (!timeline) add(info, label(order.optString("address"), 15, INK, false), 2);
        add(info, label(itemSummary(order), 14, MUTED, false), 4);
        card.addView(info, weight());
        long timestamp = order.optLong("createdAt");
        String indicator = !timeline && state(order) == 0 && timestamp > 0 ?
            Math.max(0, (System.currentTimeMillis() / 1000 - timestamp) / 60) + " min" : STATES[state(order)];
        TextView badge = label(indicator + (timeline ? "" : "  ›"), 13, INK, true);
        badge.setBackground(shape(timeline ? (state(order) == 0 ? 0xffbae6fd : 0xffdbeafe) : 0xffe0f2fe, 10));
        pad(badge, 8, 5);
        card.addView(badge);
        card.setOnClickListener(view -> { reviewing = false; details(order); });
        return card;
    }

    private String itemSummary(JSONObject order) {
        JSONArray items = order.optJSONArray("items");
        JSONObject first = items == null ? null : items.optJSONObject(0);
        if (first == null || items.length() != 1) return itemCount(order);
        return first.optInt("quantity", 1) + " × " + first.optString("name", "item");
    }

    private String itemCount(JSONObject order) {
        JSONArray items = order.optJSONArray("items");
        int count = 0;
        if (items != null) for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item != null) count += item.optInt("quantity", 1);
        }
        return count + (count == 1 ? " item" : " items");
    }

    private void details(JSONObject order) {
        activeOrder = order;
        if (reviewing) { focus(order); return; }
        page();
        body.addView(action("‹  Orders", ICE, BLUE, this::queue));
        LinearLayout overview = column();
        overview.setBackground(gradient(0xffe0f2fe, WHITE, 30));
        pad(overview, 22, 22);
        overview.addView(label("#" + order.optString("orderId") + "  ·  " + STATES[state(order)],
            14, BLUE, true));
        add(overview, label(order.optString("name", "Customer"), 30, INK, true), 8);
        add(overview, label(order.optString("deliveryWindow"), 16, INK, true), 6);
        add(overview, label(money(order.optDouble("totalAmount")), 24, INK, true), 12);
        add(body, overview, 14);
        if (demo && state(order) != 0) {
            add(body, action("Move back to pending", ICE, BLUE, () -> decide(order, 0)), 12);
        }

        LinearLayout customer = section("Customer");
        line(customer, "Name", order.optString("name"));
        String phone = order.optString("phone").trim();
        line(customer, "Phone", phone);
        LinearLayout delivery = section("Delivery");
        String address = order.optString("address").trim();
        line(delivery, "Address", address);
        line(delivery, "Window", order.optString("deliveryWindow"));
        JSONObject info = order.optJSONObject("details");
        if (info != null) line(delivery, "Notes", info.optString("notes"));

        LinearLayout items = section("Items");
        JSONArray list = order.optJSONArray("items");
        if (list != null) for (int index = 0; index < list.length(); index++) {
            JSONObject item = list.optJSONObject(index);
            if (item != null) line(items, item.optString("quantity", "–") + " × " +
                item.optString("name", "Item"), money(item.optDouble("lineTotal")));
        }
        LinearLayout payment = section("Payment");
        if (info != null) {
            charge(payment, info, "deliveryFee", "Delivery");
            charge(payment, info, "handlingFee", "Handling");
            charge(payment, info, "bisleriContainerDeposit", "Container deposit");
            double credit = info.optDouble("bisleriReturnCredit", 0);
            if (credit > 0) line(payment, "Return credit", "−" + money(credit));
            line(payment, "Method", info.optString("paymentMethod"));
        }
        add(payment, label("Total  " + money(order.optDouble("totalAmount")), 22, INK, true), 12);
        LinearLayout notification = section("Telegram notification");
        String telegram = order.optString("telegramStatus", "unknown");
        line(notification, "", telegram.equals("failed") ? "Failed to send" :
            telegram.equals("sent") ? "Sent" : telegram.equals("pending") ? "Pending" : "Unknown");
        if (demo) add(body, label("Demo order", 13, MUTED, true), 12);
        if (state(order) == 0) add(body, action("Review order", ICE, BLUE, () -> {
            reviewing = true;
            details(order);
        }), 12);
        LinearLayout footer = row();
        pad(footer, 18, 10);
        footer.setBackgroundColor(PAPER);
        TextView maps = action("Google Maps", BLUE, WHITE, () -> openMap(order, address));
        maps.setEnabled(!demo && !mapLocation(order, address).isEmpty());
        TextView call = action("Call customer", ICE, BLUE, () -> {
            Intent dial = new Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", phone, null));
            try { startActivity(dial); }
            catch (android.content.ActivityNotFoundException error) {
                Toast.makeText(this, "Phone app unavailable", Toast.LENGTH_SHORT).show();
            }
        });
        call.setEnabled(!demo && phone.matches("[+0-9().\\-\\s]{6,32}"));
        for (TextView button : new TextView[]{maps, call}) {
            button.setMinimumHeight(dp(50));
            if (!button.isEnabled()) button.setAlpha(.45f);
            LinearLayout.LayoutParams slot = weight();
            if (button == call) slot.leftMargin = dp(8);
            footer.addView(button, slot);
        }
        root.addView(footer);
    }

    private void focus(JSONObject order) {
        page();
        root.setBackground(new DeckBackground());
        getWindow().getDecorView().setSystemUiVisibility(0);
        getWindow().setStatusBarColor(0xff0c4a6e);
        getWindow().setNavigationBarColor(0xff0e7490);
        LinearLayout top = row();
        TextView back = action("‹", Color.TRANSPARENT, WHITE, this::queue);
        back.setContentDescription("Back to dispatch");
        back.setTextSize(31);
        back.setMinWidth(dp(48));
        top.addView(back);
        top.addView(new Space(this), weight());
        TextView extra = action("⋮", Color.TRANSPARENT, WHITE, () -> { reviewing = false; details(order); });
        extra.setContentDescription("Full order details");
        extra.setTextSize(25);
        extra.setMinWidth(dp(48));
        top.addView(extra);
        body.addView(top);
        TextView title = label("Review orders", 34, WHITE, true);
        title.setGravity(Gravity.CENTER);
        add(body, title, 9);
        int pending = 0;
        for (JSONObject row : dayOrders()) if (state(row) == 0) pending++;
        TextView progress = label("1 of " + pending + " pending", 16, WHITE, true);
        progress.setGravity(Gravity.CENTER);
        progress.setBackground(shape(0x38ffffff, 20));
        pad(progress, 19, 9);
        LinearLayout.LayoutParams center = new LinearLayout.LayoutParams(-2, -2);
        center.gravity = Gravity.CENTER_HORIZONTAL;
        center.topMargin = dp(10);
        body.addView(progress, center);

        LinearLayout card = column();
        card.setBackground(gradient(0xfff0f9ff, 0xffbae6fd, 28));
        pad(card, 20, 24);
        card.setElevation(dp(7));
        LinearLayout identity = row();
        View jar = new View(this) {
            private final android.graphics.Paint pen = new android.graphics.Paint(3);
            @Override protected void onDraw(android.graphics.Canvas c) {
                super.onDraw(c);
                c.save();
                c.scale(getWidth() / 60f, getHeight() / 60f);
                pen.setColor(0xff0369a1);
                pen.setStyle(android.graphics.Paint.Style.STROKE);
                pen.setStrokeWidth(1.7f);
                c.drawRoundRect(24, 11, 36, 16, 2, 2, pen);
                c.drawRoundRect(17, 18, 43, 47, 6, 6, pen);
                c.drawLine(17, 28, 43, 28, pen);
                c.drawLine(17, 39, 43, 39, pen);
                c.restore();
            }
        };
        jar.setBackground(shape(0xffdbeafe, 32));
        jar.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        identity.addView(jar, new LinearLayout.LayoutParams(dp(61), dp(61)));
        LinearLayout name = column();
        pad(name, 12, 0);
        name.addView(label(order.optString("name", "Customer"), 28, INK, true));
        name.addView(label(itemSummary(order), 17, INK, false));
        identity.addView(name, weight());
        card.addView(identity);
        View gap = new View(this);
        card.addView(gap, new LinearLayout.LayoutParams(-1, dp(20)));
        divider(card);
        LinearLayout delivery = row();
        String address = order.optString("address").trim();
        delivery.addView(label(address, 16, INK, false), weight());
        delivery.addView(label(money(order.optDouble("totalAmount")), 21, INK, true));
        add(card, delivery, 15);
        if (!demo && !mapLocation(order, address).isEmpty()) {
            TextView maps = action("Open in Maps", 0xffe0f2fe, INK, () -> openMap(order, address));
            GradientDrawable outline = shape(0xffe0f2fe, 20);
            outline.setStroke(dp(1), BLUE);
            maps.setBackground(outline);
            maps.setTextSize(17);
            add(card, maps, 17);
        }
        add(body, card, 26);
        LinearLayout footer = column();
        pad(footer, 18, 16);
        if (state(order) == 0) footer.addView(reviewControls(order));
        root.addView(footer);
    }

    private final class DeckBackground extends android.graphics.drawable.Drawable {
        private final android.graphics.Paint paint = new android.graphics.Paint(3);
        @Override public void draw(android.graphics.Canvas canvas) {
            float w = getBounds().width(), h = getBounds().height();
            if (w <= 0 || h <= 0) return;
            paint.setShader(new android.graphics.LinearGradient(0, 0, w * .7f, h,
                new int[]{0xff0c4a6e, 0xff0369a1, 0xff0284c7, 0xff0e7490},
                new float[]{0f, .48f, .78f, 1f}, android.graphics.Shader.TileMode.CLAMP));
            canvas.drawRect(0, 0, w, h, paint);
            paint.setShader(null);
            for (int i = 0; i < 2; i++) {
                float y = h * (.78f + i * .055f);
                android.graphics.Path wave = new android.graphics.Path();
                wave.moveTo(0, y);
                wave.cubicTo(w * .42f, y + h * .17f, w * .70f, y - h * .12f, w, y - h * .05f);
                wave.lineTo(w, h);
                wave.lineTo(0, h);
                wave.close();
                paint.setColor(i == 0 ? 0x579948af : 0x654c255d);
                canvas.drawPath(wave, paint);
            }
        }
        @Override public void setAlpha(int alpha) {}
        @Override public void setColorFilter(android.graphics.ColorFilter filter) {}
        @Override public int getOpacity() { return android.graphics.PixelFormat.OPAQUE; }
    }

    private String mapLocation(JSONObject order, String address) {
        JSONObject info = order.optJSONObject("details");
        double latitude = info == null ? Double.NaN : info.optDouble("latitude");
        double longitude = info == null ? Double.NaN : info.optDouble("longitude");
        return latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180
            ? latitude + "," + longitude : address;
    }

    private void openMap(JSONObject order, String address) {
        if (demo) return;
        String location = mapLocation(order, address);
        Uri url = new Uri.Builder().scheme("https").authority("www.google.com")
            .path("/maps/search/").appendQueryParameter("api", "1")
            .appendQueryParameter("query", location).build();
        try { startActivity(new Intent(Intent.ACTION_VIEW, url)); }
        catch (android.content.ActivityNotFoundException error) {
            Toast.makeText(this, "Maps or a browser is required", Toast.LENGTH_SHORT).show();
        }
    }

    private View reviewControls(JSONObject order) {
        if (saving.contains(order.optString("orderId"))) {
            return label("Saving decision…", 14, WHITE, true);
        }
        LinearLayout actions = row();
        TextView decline = action("Decline order", WHITE, 0xffa33232, () -> confirmDecline(order));
        GradientDrawable outline = shape(WHITE, 10);
        outline.setStroke(dp(1), 0xffa33232);
        decline.setBackground(new RippleDrawable(ColorStateList.valueOf(0x25a33232), outline, null));
        TextView accept = action("Accept order", ACCEPT_INK, WHITE, () -> decide(order, 1));
        decline.setMinimumHeight(dp(54));
        accept.setMinimumHeight(dp(54));
        actions.addView(decline, weight());
        LinearLayout.LayoutParams slot = weight();
        slot.leftMargin = dp(8);
        actions.addView(accept, slot);
        return actions;
    }

    private void confirmDecline(JSONObject order) {
        new AlertDialog.Builder(this).setTitle("Decline #" + order.optString("orderId") + "?")
            .setMessage(!demo ? "This records a shared decline for the team." :
                "This updates the sample order.")
            .setNegativeButton("Keep pending", null)
            .setPositiveButton("Decline", (dialog, which) -> decide(order, 2)).show();
    }

    private String key(JSONObject order) {
        return (demo ? "demo:" : "live:") + order.optString("orderId");
    }

    private int state(JSONObject order) {
        if (order == null) return 0;
        if (live && !demo) {
            String id = order.optString("orderId");
            String decision = confirmed.containsKey(id) ? confirmed.get(id) : order.optString("decision");
            return decision.equals("accepted") ? 1 : decision.equals("declined") ? 2 : 0;
        }
        return getSharedPreferences("decisions", MODE_PRIVATE).getInt(key(order), 0);
    }

    private void decide(JSONObject order, int state) {
        if (disconnected && !demo) {
            Toast.makeText(this, "Reconnect before deciding", Toast.LENGTH_SHORT).show();
            return;
        }
        if (live && !demo) {
            saveDecision(order, state);
            return;
        }
        root.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS);
        getSharedPreferences("decisions", MODE_PRIVATE).edit().putInt(key(order), state).apply();
        Toast.makeText(this, STATES[state] + (demo ? " in demo" : " on this phone"), Toast.LENGTH_SHORT).show();
        if (reviewing && state != 0) reviewNext();
        else if (activeOrder == null) queue();
        else details(order);
    }

    private void saveDecision(JSONObject order, int target) {
        String id = order.optString("orderId");
        if (state(order) != 0 || !saving.add(id)) return;
        String server = endpoint, token = credential;
        repaint();
        new Thread(() -> {
            JSONObject decision = null;
            boolean conflict = false;
            try {
                JSONObject payload = new JSONObject().put("orderId", id)
                    .put(PRODUCTION.equals(server) ? "decision" : "status", target == 1 ? "accepted" : "declined");
                ApiResponse response = request(server + (PRODUCTION.equals(server) ? "/api/dispatch/decision" : "/decisions"), token, payload);
                conflict = response.code == 409;
                if (response.code == 200 || conflict) decision = response.data;
            } catch (IOException | JSONException error) {
                // The server may have saved the decision. A retry returns the original result.
            }
            final JSONObject result = decision;
            final boolean alreadyHandled = conflict;
            runOnUiThread(() -> {
                if (isDestroyed() || isFinishing() || !live || credential != token || endpoint != server) return;
                saving.remove(id);
                String feedback = "Decision not confirmed. Refresh or try again.";
                if (result != null) {
                    String status = result.optString("decision");
                    confirmed.put(id, status);
                    root.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS);
                    feedback = alreadyHandled ? "Already " + status + " by another staff action." :
                        (target == 1 ? "Order accepted" : "Order declined");
                }
                Toast.makeText(this, feedback, Toast.LENGTH_LONG).show();
                if (reviewing && result != null && activeOrder != null &&
                    id.equals(activeOrder.optString("orderId"))) reviewNext(); else repaint();
            });
        }, "neerbeku-decision").start();
    }

    private void repaint() {
        if (activeOrder == null) queue();
        else details(activeOrder);
    }

    private void connect() {
        if (loading) return;
        new AlertDialog.Builder(this).setTitle("Connect to NeerBeku")
            .setItems(new String[]{"Continue with Google", "Staff staging service"}, (dialog, which) -> {
                if (which == 0) connectExisting(); else connectStaff();
            }).show();
    }

    private void connectExisting() {
        if (Build.VERSION.SDK_INT < 34) {
            new AlertDialog.Builder(this).setMessage("Google sign-in requires Android 14 or newer.")
                .setPositiveButton("OK", null).show();
            return;
        }
        if (loading || credential != null) return;
        loading = true;
        message = "";
        queue();
        new Thread(() -> {
            try {
                ApiResponse config = request(PRODUCTION + "/api/dispatch/session", null, null);
                if (config.code != 200 || config.data.optString("clientId").isEmpty()) {
                    authFailed("Google sign-in is unavailable on NeerBeku.");
                    return;
                }
                String clientId = config.data.getString("clientId");
                runOnUiThread(() -> { if (!isFinishing() && !isDestroyed()) promptGoogle(clientId); });
            } catch (IOException | JSONException error) {
                authFailed("Couldn't connect to NeerBeku. Please try again.");
            }
        }, "neerbeku-google-config").start();
    }

    private void promptGoogle(String clientId) {
        android.credentials.CredentialManager manager =
            getSystemService(android.credentials.CredentialManager.class);
        if (manager == null) {
            authFailed("Google sign-in is unavailable on this device.");
            return;
        }
        Bundle data = new Bundle();
        data.putString(GOOGLE_ID + "siwg.BUNDLE_KEY_SERVER_CLIENT_ID", clientId);
        data.putString(GOOGLE_ID + "BUNDLE_KEY_GOOGLE_ID_TOKEN_SUBTYPE",
            GOOGLE_ID + "TYPE_GOOGLE_ID_TOKEN_SIWG_CREDENTIAL");
        android.credentials.CredentialOption option =
            new android.credentials.CredentialOption.Builder(GOOGLE_TYPE, data, new Bundle(data)).build();
        android.credentials.GetCredentialRequest request =
            new android.credentials.GetCredentialRequest.Builder(new Bundle()).addCredentialOption(option).build();
        manager.getCredential(this, request, null, getMainExecutor(),
            new android.os.OutcomeReceiver<android.credentials.GetCredentialResponse,
                android.credentials.GetCredentialException>() {
                @Override public void onResult(android.credentials.GetCredentialResponse response) {
                    if (isFinishing() || isDestroyed()) return;
                    android.credentials.Credential result = response.getCredential();
                    String token = result.getData().getString(GOOGLE_ID + "BUNDLE_KEY_ID_TOKEN");
                    if (!GOOGLE_TYPE.equals(result.getType()) || token == null || token.isEmpty()) {
                        authFailed("Google did not return a sign-in credential.");
                        return;
                    }
                    new Thread(() -> exchangeGoogle(token), "neerbeku-google-session").start();
                }
                @Override public void onError(android.credentials.GetCredentialException error) {
                    authFailed(android.credentials.GetCredentialException.TYPE_USER_CANCELED.equals(error.getType())
                        ? "Google sign-in canceled." : "Google sign-in couldn't start. Check your Google account and app setup.");
                }
            });
    }

    private void exchangeGoogle(String token) {
        try {
            ApiResponse login = request(PRODUCTION + "/api/auth/google", null,
                new JSONObject().put("credential", token));
            if (login.code != 200 || login.session == null) {
                authFailed("NeerBeku couldn't verify Google sign-in.");
                return;
            }
            ApiResponse staff = request(PRODUCTION + "/api/dispatch/session", login.session, null);
            if (staff.code != 200 || !staff.data.optBoolean("signedIn")) {
                revokeGoogleSession(login.session);
                authFailed(staff.code == 200 ? "This Google account doesn't have staff access."
                    : "Couldn't verify staff access. Please try again.");
                return;
            }
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed()) {
                    new Thread(() -> revokeGoogleSession(login.session), "neerbeku-google-logout").start();
                    return;
                }
                readOnly = true;
                endpoint = PRODUCTION;
                credential = login.session;
                orders = new JSONArray();
                demo = false;
                activeOrder = null;
                loading = false;
                rememberStaff();
                savedCredential = credential;
                load(credential);
            });
        } catch (IOException | JSONException error) {
            authFailed("Couldn't finish signing in. Please try again.");
        }
    }

    private void authFailed(String error) {
        runOnUiThread(() -> {
            if (isFinishing() || isDestroyed()) return;
            loading = false;
            message = error;
            queue();
        });
    }

    private void revokeGoogleSession(String session) {
        try {
            request(PRODUCTION + "/api/auth/logout", session, new JSONObject());
        } catch (IOException | JSONException ignored) {
            // The local session is removed even when the device is offline.
        }
    }

    private void connectStaff() {
        EditText address = new EditText(this);
        address.setSingleLine(true);
        address.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        address.setHint("https://…workers.dev");
        address.setText(getPreferences(MODE_PRIVATE).getString("staff_endpoint", ""));
        EditText password = new EditText(this);
        password.setSingleLine(true);
        password.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        password.setHint("Your staff access code");
        password.setSaveEnabled(false);
        LinearLayout content = column();
        pad(content, 22, 4);
        content.addView(address);
        content.addView(password);
        AlertDialog dialog = new AlertDialog.Builder(this).setTitle("Staff sign-in")
            .setMessage("Enter the staff service URL and your individual access code.")
            .setView(content).setNegativeButton("Cancel", null).setPositiveButton("Connect", null).create();
        dialog.setOnShowListener(ignored -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(view -> {
            String server = address.getText().toString().trim().replaceFirst("/+$", "");
            String value = password.getText().toString().trim();
            if (!server.matches("https://[a-z0-9][a-z0-9-]*[.][a-z0-9][a-z0-9-]*[.]workers[.]dev")) {
                address.setError("Enter the HTTPS address of your staff Worker");
                return;
            }
            if (!value.matches("[a-f0-9]{64}")) {
                password.setError("Enter your 64-character staff access code");
                return;
            }
            readOnly = false;
            endpoint = server;
            password.setText("");
            dialog.dismiss();
            load(value);
        }));
        dialog.show();
    }

    private static class ApiResponse {
        final int code;
        final JSONObject data;
        final String session;
        ApiResponse(int code, JSONObject data) { this(code, data, null); }
        ApiResponse(int code, JSONObject data, String session) {
            this.session = session;
            this.code = code;
            this.data = data;
        }
    }

    private ApiResponse request(String url, String token, JSONObject payload) throws IOException, JSONException {
        URL target = new URL(url);
        HttpsURLConnection connection = (HttpsURLConnection) target.openConnection();
        try {
            connection.setRequestMethod(payload == null ? "GET" : "POST");
            connection.setConnectTimeout(10000);
            connection.setReadTimeout(12000);
            connection.setInstanceFollowRedirects(false);
            if (token != null) {
                if (PRODUCTION.equals(target.getProtocol() + "://" + target.getAuthority())) {
                    connection.setRequestProperty("Cookie", SESSION_COOKIE + "=" + token);
                } else {
                    connection.setRequestProperty("Authorization", "Bearer " + token);
                }
            }
            connection.setRequestProperty("Accept", "application/json");
            if (payload != null) {
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json");
                try (OutputStream out = connection.getOutputStream()) {
                    out.write(payload.toString().getBytes(StandardCharsets.UTF_8));
                }
            }
            int code = connection.getResponseCode();
            if (code != 200 && code != 409) return new ApiResponse(code, null);
            InputStream stream = code == 200 ? connection.getInputStream() : connection.getErrorStream();
            if (stream == null) throw new IOException("Missing response");
            try (Reader input = new InputStreamReader(stream, StandardCharsets.UTF_8)) {
                StringBuilder json = new StringBuilder();
                char[] buffer = new char[4096];
                for (int size; (size = input.read(buffer)) != -1;) {
                    if (json.length() + size > 10000000) throw new IOException("Response too large");
                    json.append(buffer, 0, size);
                }
                String session = null;
                if (url.equals(PRODUCTION + "/api/auth/google")) {
                    for (Map.Entry<String, List<String>> header : connection.getHeaderFields().entrySet()) {
                        if (!"Set-Cookie".equalsIgnoreCase(header.getKey())) continue;
                        for (String value : header.getValue()) {
                            String pair = value.split(";", 2)[0];
                            if (pair.matches(SESSION_COOKIE + "=[a-f0-9]{64}")) {
                                session = pair.substring(SESSION_COOKIE.length() + 1);
                            }
                        }
                    }
                }
                return new ApiResponse(code, new JSONObject(json.toString()), session);
            }
        } finally {
            connection.disconnect();
        }
    }

    private void load(String password) {
        if (loading || password == null) return;
        int generation = ++loadGeneration;
        Calendar tomorrow = (Calendar) day.clone();
        tomorrow.add(Calendar.DATE, 1);
        boolean existing = readOnly;
        SimpleDateFormat isoDay = new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT);
        isoDay.setTimeZone(STORE_ZONE);
        String url = endpoint + (existing
            ? "/api/dispatch/orders?day=" + isoDay.format(day.getTime())
            : "/orders?from=" + day.getTimeInMillis() / 1000 + "&to=" + tomorrow.getTimeInMillis() / 1000);
        loading = true;
        message = "";
        if (activeOrder == null) queue();
        new Thread(() -> {
            try {
                JSONArray combined = new JSONArray();
                JSONObject cursor = null;
                int nextOffset = 0;
                do {
                    String page = existing ? url + "&offset=" + nextOffset :
                        cursor == null ? url : url + "&afterTime=" + cursor.getLong("time")
                        + "&afterId=" + Uri.encode(cursor.getString("id"));
                    ApiResponse response = request(page, password, null);
                    if (response.code != 200) {
                        completeLoad(generation, null, password, response.code == 401 || response.code == 403 ?
                            (existing ? "Google session expired. Sign in again." : "Staff code is invalid or expired.") : "Order service unavailable. Try refreshing.");
                        return;
                    }
                    JSONArray batch = response.data.getJSONArray("orders");
                    for (int index = 0; index < batch.length(); index++) {
                        JSONObject order = batch.getJSONObject(index);
                        if (existing) {
                            order.put("orderId", order.getString("id"));
                            order.put("deliveryWindow", order.optString("window", ""));
                            order.put("totalAmount", order.optDouble("total", 0));
                            order.put("details", new JSONObject()
                                .put("latitude", order.opt("latitude"))
                                .put("longitude", order.opt("longitude")));
                        }
                        combined.put(order);
                    }
                    cursor = response.data.optJSONObject("next");
                    if (existing) nextOffset = response.data.optInt("nextOffset", -1);
                } while (existing ? nextOffset >= 0 : cursor != null);
                completeLoad(generation, combined, password, "");
            } catch (IOException | JSONException error) {
                completeLoad(generation, null, password, "Could not refresh. Check your connection and try again.");
            }
        }, "neerbeku-orders").start();
    }

    private void completeLoad(int generation, JSONArray result, String password, String error) {
        runOnUiThread(() -> {
            if (isFinishing() || isDestroyed() || generation != loadGeneration) return;
            loading = false;
            if (result != null) {
                if (!live || (demo && result.length() > 0)) selection = 0;
                boolean wasDemo = demo;
                demo = !readOnly && result.length() == 0;
                orders = demo ? sampleOrders() : result;
                live = true;
                disconnected = false;
                credential = password;
                if (activeOrder != null) {
                    String id = activeOrder.optString("orderId");
                    JSONObject updated = null;
                    for (int index = 0; wasDemo == demo && index < orders.length(); index++) {
                        JSONObject candidate = orders.optJSONObject(index);
                        if (candidate != null && id.equals(candidate.optString("orderId"))) updated = candidate;
                    }
                    activeOrder = updated;
                }
            } else if (error.startsWith("Staff code") || error.startsWith("Google session")) {
                disconnected = true;
                if (readOnly) {
                    orders = new JSONArray();
                    activeOrder = null;
                    live = false;
                }
                credential = null;
                savedCredential = null;
                getPreferences(MODE_PRIVATE).edit().remove("staff_session").apply();
            }
            if (result == null && !live) {
                demo = false;
                orders = new JSONArray();
                activeOrder = null;
            }
            message = error;
            if (result != null && !readOnly && !password.equals(savedCredential)) {
                rememberStaff();
                savedCredential = password;
            }
            if (activeOrder == null) queue();
            else if (result != null && state(activeOrder) != 0 && reviewing) details(activeOrder);
        });
    }

    private javax.crypto.SecretKey sessionKey() throws Exception {
        java.security.KeyStore keyStore = java.security.KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        String alias = "neerbeku-staff-session";
        if (!keyStore.containsAlias(alias)) {
            javax.crypto.KeyGenerator generator = javax.crypto.KeyGenerator.getInstance("AES", "AndroidKeyStore");
            generator.init(new android.security.keystore.KeyGenParameterSpec.Builder(alias,
                android.security.keystore.KeyProperties.PURPOSE_ENCRYPT |
                android.security.keystore.KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes("GCM").setEncryptionPaddings("NoPadding").build());
            generator.generateKey();
        }
        return (javax.crypto.SecretKey) keyStore.getKey(alias, null);
    }

    private void rememberStaff() {
        try {
            javax.crypto.Cipher cipher = javax.crypto.Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(javax.crypto.Cipher.ENCRYPT_MODE, sessionKey());
            String iv = android.util.Base64.encodeToString(cipher.getIV(), android.util.Base64.NO_WRAP);
            String encrypted = android.util.Base64.encodeToString(
                cipher.doFinal(credential.getBytes(StandardCharsets.UTF_8)), android.util.Base64.NO_WRAP);
            getPreferences(MODE_PRIVATE).edit().putString("staff_endpoint", endpoint)
                .putString("staff_session", iv + "." + encrypted).apply();
        } catch (Exception error) {
            message = "This device could not save your sign-in.";
        }
    }

    private void restoreConnection() {
        String session = getPreferences(MODE_PRIVATE).getString("staff_session", "");
        if (session.isEmpty()) return;
        try {
            String[] parts = session.split("[.]", 2);
            javax.crypto.Cipher cipher = javax.crypto.Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(javax.crypto.Cipher.DECRYPT_MODE, sessionKey(), new javax.crypto.spec.GCMParameterSpec(
                128, android.util.Base64.decode(parts[0], android.util.Base64.NO_WRAP)));
            endpoint = getPreferences(MODE_PRIVATE).getString("staff_endpoint", "");
            readOnly = PRODUCTION.equals(endpoint);
            if (!readOnly && !endpoint.matches("https://[a-z0-9][a-z0-9-]*[.][a-z0-9][a-z0-9-]*[.]workers[.]dev")) return;
            credential = new String(cipher.doFinal(android.util.Base64.decode(parts[1],
                android.util.Base64.NO_WRAP)), StandardCharsets.UTF_8);
        } catch (Exception error) {
            getPreferences(MODE_PRIVATE).edit().remove("staff_session").apply();
        }
    }

    private void signOut() {
        if (readOnly && credential != null) {
            String previousSession = credential;
            new Thread(() -> revokeGoogleSession(previousSession), "neerbeku-google-logout").start();
        }
        activeOrder = null;
        loadGeneration++;
        credential = null;
        savedCredential = null;
        getPreferences(MODE_PRIVATE).edit().remove("staff_session").apply();
        disconnected = false;
        demo = true;
        saving.clear();
        confirmed.clear();
        live = false;
        readOnly = false;
        loading = false;
        message = "";
        selection = 0;
        day = today();
        orders = sampleOrders();
        queue();
    }

    @Override public void onBackPressed() {
        if (activeOrder != null) queue();
        else super.onBackPressed();
    }

    private void page() {
        getWindow().setStatusBarColor(PAPER);
        getWindow().setNavigationBarColor(PAPER);
        root.setBackground(gradient(PAPER, WHITE, 0));
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        root.removeAllViews();
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setVerticalScrollBarEnabled(false);
        body = column();
        pad(body, 18, 19);
        scroll.addView(body);
        root.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        body.setAlpha(0.84f);
        body.animate().alpha(1f).setDuration(160).start();
    }

    private LinearLayout section(String title) {
        LinearLayout block = panel();
        block.addView(label(title, 18, INK, true));
        add(body, block, 14);
        return block;
    }

    private void line(LinearLayout block, String heading, String value) {
        if (!value.isEmpty()) add(block, label(heading.isEmpty() ? value : heading + "  ·  " + value,
            15, MUTED, false), 7);
    }

    private void charge(LinearLayout block, JSONObject info, String key, String heading) {
        double amount = info.optDouble(key, 0);
        if (amount > 0) line(block, heading, money(amount));
    }

    private String money(double amount) {
        if (Double.isNaN(amount) || Double.isInfinite(amount)) return "—";
        return NumberFormat.getCurrencyInstance(new Locale("en", "IN")).format(amount);
    }

    private LinearLayout column() {
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        return layout;
    }

    private LinearLayout row() {
        LinearLayout layout = new LinearLayout(this);
        layout.setGravity(Gravity.CENTER_VERTICAL);
        return layout;
    }

    private LinearLayout panel() {
        LinearLayout layout = column();
        GradientDrawable surface = shape(WHITE, 26);
        surface.setStroke(dp(1), 0xffcfe7f3);
        layout.setBackground(surface);
        pad(layout, 18, 17);
        return layout;
    }

    private TextView label(String text, float size, int color, boolean bold) {
        TextView view = new TextView(this);
        view.setText(text);
        view.setTextSize(size);
        view.setTextColor(color);
        view.setTypeface(Typeface.create(bold ? "sans-serif-medium" : "sans-serif", Typeface.NORMAL));
        return view;
    }

    private TextView action(String text, int background, int foreground, Runnable run) {
        Button view = new Button(this, null, android.R.attr.borderlessButtonStyle);
        view.setText(text);
        view.setTextSize(13);
        view.setTextColor(foreground);
        view.setAllCaps(false);
        view.setMinWidth(0);
        view.setMinimumWidth(0);
        view.setMinimumHeight(dp(48));
        view.setBackground(new RippleDrawable(ColorStateList.valueOf(0x2857134f), shape(background, 23), null));
        view.setGravity(Gravity.CENTER);
        pad(view, 7, 6);
        view.setOnClickListener(ignored -> run.run());
        return view;
    }

    private LinearLayout.LayoutParams weight() {
        return new LinearLayout.LayoutParams(0, -2, 1);
    }

    private GradientDrawable gradient(int start, int end, int radius) {
        GradientDrawable drawable = new GradientDrawable(GradientDrawable.Orientation.TL_BR,
            new int[]{start, end});
        drawable.setCornerRadius(dp(radius));
        return drawable;
    }

    private GradientDrawable shape(int color, int radius) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setColor(color);
        drawable.setCornerRadius(dp(radius));
        return drawable;
    }

    private void add(LinearLayout parent, View child, int top) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
        params.topMargin = dp(top);
        parent.addView(child, params);
    }

    private void pad(View view, int horizontal, int vertical) {
        view.setPadding(dp(horizontal), dp(vertical), dp(horizontal), dp(vertical));
    }

    private int dp(float value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
