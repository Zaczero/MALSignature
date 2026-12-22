let
  pkgs =
    import
      (fetchTarball "https://github.com/NixOS/nixpkgs/archive/1e69be93f90631933f1b6cb823bc985c152d2575.tar.gz")
      { };
in
pkgs.mkShellNoCC {
  packages = with pkgs; [
    bun
    git
    nodejs # Wrangler's CLI runtime; the application server runs on Bun.
    sentry-cli
    typescript
    util-linux
    biome
    (writeShellScriptBin "nixpkgs-update" ''exec bun scripts/nixpkgs-update.ts "$@"'')
  ];
  LD_LIBRARY_PATH = pkgs.lib.makeLibraryPath [ pkgs.stdenv.cc.cc.lib ];
  NIX_SSL_CERT_FILE = "${pkgs.cacert}/etc/ssl/certs/ca-bundle.crt";
  shellHook = ''
    bun install --frozen-lockfile
  '';
}
