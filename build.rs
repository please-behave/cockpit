fn main() {
    println!("cargo:rerun-if-changed=vendor/ledger-schemas");
    println!("cargo:rerun-if-changed=frontend/dist/assets");
    println!("cargo:rerun-if-changed=frontend/dist/index.html");
    println!("cargo:rerun-if-changed=frontend/dist/sign-in.html");
    println!("cargo:rerun-if-changed=frontend/dist/sign-in-unavailable.html");
    println!("cargo:rerun-if-changed=frontend/dist/consent.html");
}
