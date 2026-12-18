use super::*;

#[cfg(debug_assertions)]
#[test]
fn selection_is_single_and_private() {
    let root = tempfile::tempdir().unwrap();
    let file = root.path().join("example.txt");
    fs::write(&file, b"sample").unwrap();
    let slot = DropSlot::default();
    assert!(select_file(&slot, root.path().to_owned()).is_err());
    let first = select_file(&slot, file.clone()).unwrap();
    let second = select_file(&slot, file.clone()).unwrap();
    assert_eq!(second["name"], "example.txt");
    assert_eq!(second["size"], 6);
    assert_ne!(first["selection"], second["selection"]);
    assert!(!second.to_string().contains(root.path().to_str().unwrap()));
    let (id, path) = slot.0.lock().unwrap().take().unwrap();
    assert_eq!(id, second["selection"]);
    assert_eq!(path, file);
}

#[tokio::test]
#[ignore = "isolated integration.sh resource-client only"]
async fn bridge() {
    use std::io::BufRead;
    let root = tempfile::tempdir().unwrap();
    let src = root.path().join("example.bin");
    fs::write(&src, vec![77; 196609]).unwrap();
    for line in std::io::stdin().lock().lines() {
        let value: Value = serde_json::from_str(&line.unwrap()).unwrap();
        let server = value["server"].as_str().unwrap();
        assert!(server.starts_with("http://127.0.0.1:"));
        let account = value["account"].as_str().unwrap();
        let path = store::scope(root.path(), server, account).unwrap();
        let step: Step = serde_json::from_value(value["step"].clone()).unwrap();
        let result = if step.action == "import" {
            store::import(&path, &src, step.size.unwrap())
        } else {
            execute(
                &client(server).unwrap(),
                server,
                value["token"].as_str().unwrap(),
                &path,
                step,
            )
            .await
        };
        println!("RESULT {}", serde_json::to_string(&result).unwrap());
    }
}

#[test]
fn vector() {
    let mut f = Format::new(
        Uuid::parse_str("00112233-4455-4677-8899-aabbccddeeff").unwrap(),
        3,
        1048576,
        &"11".repeat(32),
    )
    .unwrap();
    let mut b =
        hex::decode("000102030405060708090a0b7281d5d677ae46eb0560179510c1ff70e8d73b").unwrap();
    assert!(f.open(1, &mut b).is_err());
    assert!(f.open(0, &mut b[..30]).is_err());
    let mut corrupt = b.clone();
    corrupt[12] ^= 1;
    assert!(f.open(0, &mut corrupt).is_err());
    assert_eq!(f.open(0, &mut b).unwrap(), b"abc");
    f.id = Uuid::nil();
    assert!(
        f.open(
            0,
            &mut hex::decode("000102030405060708090a0b7281d5d677ae46eb0560179510c1ff70e8d73b")
                .unwrap()
        )
        .is_err()
    );
}

#[test]
fn roundtrip() {
    let tmp = tempfile::tempdir().unwrap();
    let base = tmp.path();
    let src = base.join("input");
    fs::write(&src, vec![7; 8193]).unwrap();
    let a = store::scope(base, "https://one.invalid", "a").unwrap();
    let b = store::scope(base, "https://one.invalid", "b").unwrap();
    assert_ne!(a, store::scope(base, "https://two.invalid", "a").unwrap());
    let item = store::import(&a, &src, 9000).unwrap();
    assert_eq!(item, store::import(&a, &src, 9000).unwrap());
    let h = item["sha256"].as_str().unwrap();
    let p = store::object(&a, h).unwrap();
    let q = store::object(&b, h).unwrap();
    assert!(!q.exists());
    let stage = a.join("temp");
    let fmt = Format::new(Uuid::nil(), 8193, 4096, &"22".repeat(32)).unwrap();
    fmt.stage(&p, h, &stage).unwrap();
    let original = fs::read(&stage).unwrap();
    fmt.stage(&p, h, &stage).unwrap();
    assert_eq!(original, fs::read(&stage).unwrap());
    fmt.restore(&stage, &q, h).unwrap();
    assert!(store::verify(&q, h, 8193).unwrap());
    assert!(store::object(&b, "../secret").is_err());
    #[cfg(unix)]
    {
        let link = b.join("link");
        std::os::unix::fs::symlink(src, &link).unwrap();
        assert!(store::safe(&link).is_err());
    }
    assert!(client("http://example.org").is_err());
    assert!(client("https://example.org/a").is_err());
}
