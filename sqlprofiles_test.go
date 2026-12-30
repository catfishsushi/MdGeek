package main

import (
	"errors"
	"os"
	"strings"
	"testing"

	"github.com/zalando/go-keyring"
)

func TestSQLProfiles(t *testing.T) {
	dir := t.TempDir()
	for _, k := range []string{"HOME", "XDG_CONFIG_HOME", "APPDATA"} {
		t.Setenv(k, dir)
	}
	keyring.MockInit()
	a := &App{}
	if err := a.SetSetting(profileSetting, `[{"host":"db","port":0,"database":"sales","user":"reader"}]`); err != nil {
		t.Fatal(err)
	}
	list, err := a.SQLServerProfiles()
	if err != nil || len(list) != 1 || list[0].ID == "" {
		t.Fatal("legacy profile missing", err)
	}
	p := list[0]
	p.UseKeyring = true
	p.Name = "Reports"
	p, err = a.updateProfile(p, "private-password", false)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(a.GetSetting(profileSetting), "private-password") {
		t.Fatal("password in settings")
	}
	list, err = (&App{}).SQLServerProfiles()
	if err != nil || len(list) != 1 || list[0] != p {
		t.Fatal("wrong saved profile", err)
	}
	if _, _, _, err = p.resolve(nil, "", true); err == nil {
		t.Fatal("used saved credentials without verification")
	}
	edited := p
	edited.Host = "different"
	if _, _, _, err = edited.resolve(nil, "", false); err == nil {
		t.Fatal("reused password for different server")
	}
	p.Name = "Renamed"
	p, err = a.updateProfile(p, "", false)
	if err != nil {
		t.Fatal(err)
	}
	if _, s, _, err := p.resolve(nil, "", false); err != nil || s != "private-password" {
		t.Fatal("rename lost password", err)
	}
	edited, err = a.updateProfile(edited, "replacement", false)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = keyring.Get(credentialService, p.credentialKey()); !errors.Is(err, keyring.ErrNotFound) {
		t.Fatal("old credential remained")
	}
	if err = a.ForgetSQLServer(edited.ID); err != nil {
		t.Fatal(err)
	}
	if _, err = keyring.Get(credentialService, edited.credentialKey()); !errors.Is(err, keyring.ErrNotFound) || a.GetSetting(profileSetting) != "[]" {
		t.Fatal("forget did not clear both stores")
	}
	keyring.MockInitWithError(errors.New("locked"))
	defer keyring.MockInit()
	if _, err = a.updateProfile(SQLServerProfile{UseKeyring: true}, "test", false); err == nil || a.GetSetting(profileSetting) != "[]" {
		t.Fatal("saved despite locked keyring")
	}
}

func TestSQLVariables(t *testing.T) {
	const name = "MDGEEK_SQL_UNIT_TEST"
	t.Setenv(name, "Server=db,1435;Database=sales;User Id=reader;Password=private-password;Encrypt=false;TrustServerCertificate=true")
	t.Setenv("OTHER_VAR", "untouched")
	vars := takeSQLVariables()
	if os.Getenv(name) != "" || os.Getenv("OTHER_VAR") != "untouched" {
		t.Fatal("unexpected child environment")
	}
	p := SQLServerProfile{Variable: name}
	target, secret, trust, err := p.resolve(vars, "", false)
	if err != nil || target.Host != "db" || target.Port != 1435 || target.Database != "sales" || target.User != "reader" || secret != "private-password" {
		t.Fatal("invalid variable resolution", err)
	}
	cfg, err := target.config(secret, trust)
	if err != nil || cfg.TLSConfig == nil || !cfg.TLSConfig.InsecureSkipVerify {
		t.Fatal("ignored TrustServerCertificate=true, or turned encryption off", err)
	}
	// Only an explicit true may skip the check, even if the form asked to trust.
	for options, want := range map[string]bool{
		"":                              false,
		"Encrypt=true":                  false,
		"TrustServerCertificate=false":  false,
		"Trust Server Certificate=True": true,
		"Encrypt=strict;TrustServerCertificate=true": false,
	} {
		vars[name] = "Server=db;Database=sales;User Id=reader;Password=private-password;" + options
		if _, _, trust, err := p.resolve(vars, "", true); err != nil || trust != want {
			t.Errorf("%q: trust = %v, want %v (%v)", options, trust, want, err)
		}
	}
	vars[name] = "Server=db;Port=private-password"
	if _, _, _, err = p.resolve(vars, "", false); err == nil || strings.Contains(err.Error(), "private-password") {
		t.Fatal("unsafe error")
	}
	p.Variable = "OTHER_VAR"
	if _, _, _, err = p.resolve(vars, "", false); err == nil {
		t.Fatal("accepted unrelated variable")
	}
}
