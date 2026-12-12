// Thin controller: the logic lives in middleware/auth.js (createAuth).
export function authController(auth) {
  return {
    login: (req, res, next) => {
      try {
        auth.login(req, res);
      } catch (err) {
        next(err);
      }
    },
    logout: (req, res) => auth.logout(req, res),
    me: (req, res) => auth.me(req, res),
  };
}
