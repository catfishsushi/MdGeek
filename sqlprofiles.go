package main

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"sync"

	"github.com/microsoft/go-mssqldb/msdsn"
	"github.com/zalando/go-keyring"
)

const profileSetting = "sqlServerProfiles"
const credentialService = "MdGeek SQL Server"

var profilesMu sync.Mutex
var sqlVariableName = regexp.MustCompile(`^MDGEEK_SQL_[A-Z0-9_]+$`)

// Capture once before starting the desktop UI or any child processes.
func takeSQLVariables() map[string]string {
	variables := make(map[string]string)
	for _, entry := range os.Environ() {
		name, value, _ := strings.Cut(entry, "=")
		upper := strings.ToUpper(name)
		if strings.HasPrefix(upper, "MDGEEK_SQL_") {
			os.Unsetenv(name)
			if runtime.GOOS == "windows" {
				name = upper
			}
			variables[name] = value
		}
	}
	return variables
}

func (a *App) SQLServerProfiles() ([]SQLServerProfile, error) {
	list := []SQLServerProfile{}
	raw := a.GetSetting(profileSetting)
	if raw != "" && (json.Unmarshal([]byte(raw), &list) != nil || list == nil) {
		return nil, errors.New("could not read saved SQL Server connections")
	}
	for i := range list {
		// Older profiles had no ID. Keep it stable until the first save.
		if list[i].ID == "" {
			list[i].ID = fmt.Sprintf("legacy-%d-%s", i, list[i].credentialKey())
		}
	}
	return list, nil
}

// Include the destination so editing settings cannot redirect a stored password.
func (p SQLServerProfile) credentialKey() string {
	data, _ := json.Marshal([]any{p.ID, p.Host, p.Port, p.Database, p.User, p.WindowsAuth})
	return fmt.Sprintf("%x", sha256.Sum256(data))
}

func (p SQLServerProfile) resolve(variables map[string]string, password string, trust bool) (SQLServerProfile, string, bool, error) {
	if p.Variable != "" {
		if !sqlVariableName.MatchString(p.Variable) || variables[p.Variable] == "" {
			return p, "", false, errors.New("set an MDGEEK_SQL_ variable before starting MdGeek, then restart the app")
		}
		// Only copy connection details. Encryption and login rules match manual connections.
		cfg, err := msdsn.Parse(variables[p.Variable])
		if err != nil || cfg.Parameters[msdsn.Server] == "" || cfg.Host == "" || cfg.Database == "" || cfg.User == "" || cfg.Password == "" {
			return p, "", false, errors.New("the variable must contain a SQL Server connection string with server, database, user ID and password")
		}
		p.Host, p.Port, p.Database, p.User = cfg.Host, int(cfg.Port), cfg.Database, cfg.User
		if cfg.Instance != "" {
			p.Host += "\\" + cfg.Instance
		}
		// The driver trusts any certificate when encryption settings are missing,
		// so require the option to be present in the connection string.
		_, explicit := cfg.Parameters[msdsn.TrustServerCertificate]
		return p, cfg.Password, explicit && cfg.TrustServerCertificate, nil
	}
	if p.UseKeyring && trust {
		return p, "", false, errors.New("verify the server certificate to use a saved password")
	}
	if p.UseKeyring && password == "" {
		secret, err := keyring.Get(credentialService, p.credentialKey())
		if err != nil {
			return p, "", false, errors.New("could not read the saved password. Unlock your keyring or enter the password again")
		}
		password = secret
	}
	return p, password, trust, nil
}

func deleteCredential(p SQLServerProfile) error {
	if p.UseKeyring {
		if err := keyring.Delete(credentialService, p.credentialKey()); err != nil && !errors.Is(err, keyring.ErrNotFound) {
			return errors.New("could not remove the previous password. Unlock your keyring and try again")
		}
	}
	return nil
}

func (a *App) ForgetSQLServer(id string) error {
	_, err := a.updateProfile(SQLServerProfile{ID: id}, "", true)
	return err
}

func (a *App) updateProfile(p SQLServerProfile, password string, forget bool) (SQLServerProfile, error) {
	profilesMu.Lock()
	defer profilesMu.Unlock()
	list, err := a.SQLServerProfiles()
	if err != nil {
		return p, err
	}
	var old SQLServerProfile
	if p.ID != "" || forget {
		i := slices.IndexFunc(list, func(v SQLServerProfile) bool { return v.ID == p.ID })
		if i < 0 {
			return p, errors.New("saved connection no longer exists")
		}
		old = list[i]
		list = slices.Delete(list, i, i+1)
	} else {
		p.ID = rand.Text()
	}
	if !forget {
		for _, v := range list {
			if p.Name != "" && strings.EqualFold(v.Name, p.Name) {
				return p, errors.New("choose a different connection name")
			}
		}
		list = append([]SQLServerProfile{p}, list...)
	}
	changed := forget || !p.UseKeyring || old.credentialKey() != p.credentialKey()
	if !forget && p.UseKeyring && password != "" {
		if err := keyring.Set(credentialService, p.credentialKey(), password); err != nil {
			return p, errors.New("could not save the password. Unlock your keyring or turn off Remember credentials")
		}
	}
	cleanup := func() {
		if changed && !forget && p.UseKeyring {
			_ = deleteCredential(p)
		}
	}
	if changed {
		if err := deleteCredential(old); err != nil {
			cleanup()
			return p, err
		}
	}
	data, _ := json.Marshal(list)
	if err := a.SetSetting(profileSetting, string(data)); err != nil {
		cleanup()
		return p, errors.New("could not save connections. You may need to re-enter your password")
	}
	return p, nil
}

type SQLServerResult struct {
	ID      string           `json:"id"`
	Profile SQLServerProfile `json:"profile"`
	Target  string           `json:"target"`
}

func (a *App) OpenSQLServer(p SQLServerProfile, password string, trust bool, action string) (SQLServerResult, error) {
	var result SQLServerResult
	if action != "test" && action != "save" && action != "connect" && action != "saveConnect" {
		return result, errors.New("invalid connection action")
	}
	p.Name = strings.TrimSpace(p.Name)
	if len(p.Name) > 256 {
		return result, errors.New("connection name is too long")
	}
	if p.Variable != "" {
		p = SQLServerProfile{ID: p.ID, Name: p.Name, Variable: p.Variable}
	} else if p.WindowsAuth && runtime.GOOS == "windows" {
		p.User = ""
		p.UseKeyring = false
	}
	target, secret, trust, err := p.resolve(a.sqlVariables, password, trust)
	if err != nil {
		return result, err
	}
	id, err := a.connectSQLServer(target, secret, trust, action == "test" || action == "save")
	if err != nil {
		return result, err
	}
	if action == "save" || action == "saveConnect" {
		p, err = a.updateProfile(p, password, false)
		if err != nil {
			a.CloseSQLServer(id)
			return result, err
		}
	}
	label := target.Host
	if target.Port > 0 {
		label += fmt.Sprintf(",%d", target.Port)
	}
	label += " / " + target.Database
	if target.User != "" {
		label += " · " + target.User
	}
	return SQLServerResult{ID: id, Profile: p, Target: label}, nil
}
