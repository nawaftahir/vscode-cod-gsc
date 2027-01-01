main()
{
    // Variadic format helpers accept 1 or many arguments
    printf("hello\n");
    printf("%s = %d (%f)\n", "score", 42, 1.5);
    s1 = sprintf("plain");
    s2 = sprintf("% % %", "a", "b", "c");

    // Optional args work with both omitted and provided counts
    self enableBounce();
    self enableBounce(0.5, 0.25);
    self enableGravity();
    self enableGravity(true, false);
    c1 = getEntityCount();
    c2 = getEntityCount(true);
    self disableItemPickup();
    self disableItemPickup(true);
    self forceShot();
    self forceShot(false);
    r1 = self isRechambering();
    r2 = self isRechambering(0);
    h1 = self isHoldingWeaponDown();
    h2 = self isHoldingWeaponDown(true);

    // Newly added modules and CoD2x-compatible aliases
    g = graphCreate(true, 1024);
    path = graphFindPath(g, 0, 1);
    data = json_parse("{\"ok\":true}");
    raw = json_stringify(data, true);
    h = sha256(strReplace("a-b", "-", "_"), 2);
    tags = self getTags();
    dmg = self getPlayerWeaponDamage("kar98k_mp");
    httpFetch("https://example.com", "GET", "", "", 5, ::onDone, ::onError, true);
    http_fetch("https://example.com", "GET", "", "", 5, ::onDone, ::onError);
    ws = webSocketConnect("wss://example.com", "", ::onOpen, ::onMsg, ::onClose, ::onError, 2000, 15000, false);
    ws2 = websocket_connect("wss://example.com", "", ::onOpen, ::onMsg, ::onClose, ::onError);
}

onDone(status, body, headers) {}
onError(err) {}
onOpen() {}
onMsg(msg) {}
onClose(byRemote, full) {}
