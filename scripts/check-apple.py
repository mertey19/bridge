"""Check Xcode's actual target settings, simulator inventory and test results."""

import json
import plistlib
import re
import sys
from pathlib import Path


def require(condition, reason):
    if not condition:
        raise SystemExit(reason)


def settings(rows, expected):
    targets = {row["target"]: row["buildSettings"] for row in rows}
    ids = {"Bridge": "", "BridgeShare": ".share", "BridgeTests": ".tests"}
    require(ids.keys() <= targets.keys(), "Expected all three Bridge targets")
    prefix = targets["Bridge"]["BRIDGE_PREFIX"]
    if expected != "local":
        require(prefix == expected, "Signing prefix override did not take effect")
    require(prefix and "$(" not in prefix, "Unresolved app identifier")
    for name, suffix in ids.items():
        config = targets[name]
        require(config["BRIDGE_PREFIX"] == prefix, name + " prefix mismatch")
        require(config["PRODUCT_BUNDLE_IDENTIFIER"] == prefix + suffix, name + " bundle ID mismatch")
        if name == "BridgeTests":
            continue
        root = Path(config["SRCROOT"])
        with (root / config["CODE_SIGN_ENTITLEMENTS"]).open("rb") as file:
            entitlements = plistlib.load(file)
        with (root / config["INFOPLIST_FILE"]).open("rb") as file:
            info = plistlib.load(file)
        for key, setting, value in (
            ("BridgeGroup", "com.apple.security.application-groups", "group." + prefix),
            ("KeyGroup", "keychain-access-groups", "$(AppIdentifierPrefix)" + prefix + ".shared"),
        ):
            require(info[key].replace("$(BRIDGE_PREFIX)", prefix) == value, name + " " + key)
            groups = [entry.replace("$(BRIDGE_PREFIX)", prefix) for entry in entitlements[setting]]
            require(groups == [value], name + " entitlement mismatch")
    print("Bundle identifiers and shared groups match")


def simulator(inventory):
    phones = []
    for runtime, devices in inventory["devices"].items():
        match = re.search(r"\.iOS-(\d+)(?:-(\d+))?", runtime)
        if match and int(match[1]) >= 17:
            version = (int(match[1]), int(match[2] or 0))
            for device in devices:
                if device["name"].startswith("iPhone") and device.get("isAvailable", True):
                    phones.append((version, device["udid"]))
    require(phones, "Install an available iPhone simulator for iOS 17 or later")
    print(max(phones)[1])


def results(report):
    expected = set()
    for source in Path("Tests").glob("*.swift"):
        expected.update(re.findall(r"\bfunc\s+(test\w+)\s*\(", source.read_text(encoding="utf8")))
    require(expected, "Missing XCTest sources")
    passed = set()
    nodes = list(report["testNodes"])
    while nodes:
        node = nodes.pop()
        nodes.extend(node.get("children", []))
        if node.get("nodeType") != "Test Case":
            continue
        name = node["name"].split("(")[0].split("/")[-1].split(".")[-1]
        require(node.get("result") == "Passed", "Unsuccessful test " + name)
        passed.add(name)
    require(passed, "No XCTest cases ran")
    require(expected <= passed, "Missing results for " + ", ".join(sorted(expected - passed)))
    print(f"{len(passed)} XCTest cases passed")


if __name__ == "__main__":
    command = sys.argv[1]
    data = json.load(sys.stdin)
    if command == "settings":
        settings(data, sys.argv[2])
    elif command == "simulator":
        simulator(data)
    elif command == "tests":
        results(data)
    else:
        raise SystemExit("Unexpected check")
